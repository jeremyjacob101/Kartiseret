"""Plan a single mapping run from guarded database reads. No persistent state."""
from collections import Counter
from datetime import date, timedelta
import os
import sys
from uuid import UUID

from backend.dataflow.utils.DataflowHelpers import DataflowHelpers
from backend.dataflow.utils.PostgresPublicationPublisher import PostgresPublicationPublisher
from backend.dataflow.utils.PipelineCheckpoints import PipelineCheckpoints


class ManifestOrder(PipelineCheckpoints, DataflowHelpers):
    """Use the mapper's exact ordering, including failed attempts and aliases."""


def select_groups(table, manifests, groups):
    if not isinstance(groups, list):
        raise ValueError("Missing screening groups")
    known = {row["snapshot_id"] for row in manifests if row["table_name"] == table}
    latest = ManifestOrder()._latestScrapeSnapshots(table, manifests)
    current = {row["snapshot_id"] for row in latest.values()}
    seen, required = set(), {}
    for sid, count, work in groups:
        if (sid is not None and str(UUID(sid)) != sid) or sid in seen:
            raise ValueError("Invalid snapshot identity")
        if type(count) is not int or count < 1 or type(work) is not bool:
            raise ValueError("Invalid screening counts")
        seen.add(sid)
        # Mapping uses only the latest attempt per source. Older pending rows
        # stay untouched in Postgres unless cleaning/dedupe/retention needs them.
        if work or sid is None or sid not in known or sid in current:
            required[sid] = count
    return required


def plan(workspace, table):
    if os.getenv("KARTISERET_FULL_READ") == "1":
        return None
    from backend.utils.supabase.clear_old_entries import ALL_SHOWTIMES_CUTOFF_DAYS_AGO, ALL_THEQUES_CUTOFF_DAYS_AGO
    days = ALL_SHOWTIMES_CUTOFF_DAYS_AGO if table == "allShowtimes" else ALL_THEQUES_CUTOFF_DAYS_AGO
    cutoff = (date.today() - timedelta(days=days)).isoformat()
    manifests = workspace._load("pipeline_scrape_snapshots")
    try:
        publisher = PostgresPublicationPublisher.from_environment()
        groups = publisher.screening_scope(table, cutoff) if publisher else workspace.client.rpc("publication_screening_scope", {
            "p_table": table, "p_cutoff": cutoff,
        }).execute().data
        required = select_groups(table, manifests, groups)
    except Exception as error:
        print(f"{table}: full screening scan ({type(error).__name__})", file=sys.stderr)
        return None
    workspace.screening_cutoffs[table] = cutoff
    return required


def verify(rows, required):
    if (Counter(row["snapshot_id"] for row in rows) != required
            or len({row["id"] for row in rows}) != len(rows)):
        raise RuntimeError("Incomplete screening groups; publication refused")
    rows.sort(key=lambda row: row["id"])
