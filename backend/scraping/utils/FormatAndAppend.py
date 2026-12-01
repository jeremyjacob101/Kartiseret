import json
from datetime import date

SCRAPE_INSERT_MAX_ROWS = 200
SCRAPE_INSERT_MAX_BYTES = 256 * 1024


def _upload_batches(rows):
    """Bound SQL/JSON work per request, including UTF-8 multibyte titles."""
    batch, size = [], 2
    for row in rows:
        row_bytes = len(json.dumps(row, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode("utf-8"))
        if row_bytes + 2 > SCRAPE_INSERT_MAX_BYTES:
            raise ValueError("A scraped row exceeds the upload request limit")
        extra = row_bytes + bool(batch)
        if batch and (len(batch) >= SCRAPE_INSERT_MAX_ROWS or size + extra > SCRAPE_INSERT_MAX_BYTES):
            yield batch
            batch, size = [], 2
        size += row_bytes + bool(batch)
        batch.append(row)
    if batch:
        yield batch


def _format_rows_from_gathering_info(self):
    info = getattr(self, "gathering_info", {})
    if not isinstance(info, dict):
        return [], []

    active_columns = [name for name, values in info.items() if isinstance(values, list) and len(values) > 0]
    max_rows = max((len(info[name]) for name in active_columns), default=0)

    if not active_columns or max_rows == 0:
        return [], []

    rows = []
    for row_index in range(max_rows):
        row_data = {}
        for column_name in active_columns:
            column_values = info[column_name]
            value = column_values[row_index] if row_index < len(column_values) else None

            if isinstance(value, str):
                value = value.strip()
                if value == "":
                    continue
            elif value is None:
                continue
            else:
                try:
                    if hasattr(value, "__len__") and len(value) == 0:
                        continue
                except Exception:
                    pass

            if isinstance(value, (dict, list, tuple, set)):
                value = json.dumps(value, ensure_ascii=False)

            row_data[column_name] = value

        if row_data:
            rows.append(row_data)

    return rows, active_columns


def formatAndWriteCsv(self, successful: bool):
    """Persist the attempt's row output in D1; the legacy name avoids churn.

    This intentionally does not emit a CSV into the checkout. Failed D1 writes
    propagate and leave a local recovery envelope for explicit manual recovery.
    """
    # Reuse the exact payload sent to Supabase so D1 retains its snapshot_id
    # and cannot drift if gathering_info changes between the two writes.
    rows = getattr(self, "_uploaded_scrape_rows", None)
    if rows is None:
        rows, _columns = _format_rows_from_gathering_info(self)
    else:
        rows = [dict(row) for row in rows]
    if not rows:
        return None
    from backend.utils.log.run_storage import RunArtifactStore

    RunArtifactStore().save_scraped_rows(
        run_id=int(self.run_id),
        scraper=getattr(self, "_artifact_item_name", None) or self.__class__.__name__,
        attempt=int(getattr(self, "_artifact_attempt", None) or 1),
        successful=bool(successful),
        rows=rows,
    )
    return len(rows)


def formatAndUpload(self):
    self._uploaded_scrape_rows = None
    self._snapshot_row_count = 0
    rows, _columns = _format_rows_from_gathering_info(self)
    if not rows:
        if not getattr(self, "_empty_snapshot_evidence", None):
            raise Exception("Empty gathering_info table without confirmed empty-source evidence")
        self._snapshot_row_count = 0
        self._uploaded_scrape_rows = []
        return None
    snapshot_id = getattr(self, "snapshot_id", None)
    if snapshot_id:
        for row in rows:
            row["snapshot_id"] = snapshot_id
    if self.supabase_table_name == "allSoons":
        # Scrapers share gathering_info and format normalization. Coming-soon
        # rows have no venue/session columns, even when a title (for example
        # Infinity Vision) causes the shared normalizer to populate one.
        session_columns = {
            "showtime", "english_href", "hebrew_href", "screening_type",
            "screening_tech", "dub_language", "date_of_showing", "screening_city",
        }
        rows = [{key: value for key, value in row.items() if key not in session_columns} for row in rows]
        for row in rows:
            date.fromisoformat(row.get("release_date") or "")
    # Save a copy before the request so failed upload attempts retain the
    # same snapshot identity in D1 recovery/logging too.
    self._uploaded_scrape_rows = [dict(row) for row in rows]
    result = None
    for batch in _upload_batches(rows):
        from backend.utils.log.shared_cleanup import (
            _cleanup_apply_from_environment,
            current_run_lease_guard,
        )
        from backend.utils.supabase.storage_guard import ensure_scrape_upload_allowed

        ensure_scrape_upload_allowed(
            self.supabase,
            lease_guard=current_run_lease_guard(),
            apply=_cleanup_apply_from_environment(),
        )
        # The manifest stays running until every batch is acknowledged. Failed
        # partial attempts cannot authorize matching or stale-screening deletion.
        result = self.supabase.table(self.supabase_table_name).insert(batch, returning="minimal").execute()
    self._snapshot_row_count = len(rows)
    return result


class AppendToInfo:
    def appendToGatheringInfo(self, print_info=False):
        self.fixScreeningType()
        self.fixScreeningTech()
        self.fixCinemaName()
        self.fixLanguage()
        self.fixRating()

        self.gathering_info["showtime"].append(self.showtime)
        self.gathering_info["english_title"].append(self.english_title)
        self.gathering_info["hebrew_title"].append(self.hebrew_title)
        self.gathering_info["english_href"].append(self.english_href)
        self.gathering_info["hebrew_href"].append(self.hebrew_href)
        self.gathering_info.setdefault("hebrew_poster_link", []).append(getattr(self, "hebrew_poster_link", None))
        self.gathering_info["screening_type"].append(self.screening_type)
        self.gathering_info["screening_tech"].append(self.screening_tech)
        self.gathering_info["original_language"].append(self.original_language)
        self.gathering_info["dub_language"].append(self.dub_language)
        self.gathering_info["date_of_showing"].append(self.date_of_showing)
        self.gathering_info["release_year"].append(self.release_year)
        self.gathering_info["release_date"].append(self.release_date)
        self.gathering_info["directed_by"].append(self.directed_by)
        self.gathering_info["runtime"].append(self.runtime)
        self.gathering_info["rating"].append(self.rating)
        self.gathering_info["screening_city"].append(self.screening_city)
        self.gathering_info["cinema"].append(self.CINEMA_NAME)
        self.gathering_info["run_id"].append(self.run_id)

        if print_info:
            self.printRow()
