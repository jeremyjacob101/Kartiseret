from backend.dataflow.BaseDataflow import BaseDataflow
from collections import defaultdict


class ComingSoonsClean(BaseDataflow):
    MAIN_TABLE_NAME = "allSoons"
    HELPER_TABLE_NAME = "tableFixes"

    def logic(self):
        self.dedupeAllSoons(self.MAIN_TABLE_NAME)
        _, tmdb_fix_by_title, _ = self.buildTmdbFixMaps(self.helper_table_rows)

        for row in self.rawRowsForCleaning(self.MAIN_TABLE_NAME, self.main_table_rows):
            if row.get("cleaned") is True:
                continue
            if self.tmdbFixMatch(row.get("english_title"), tmdb_fix_by_title):
                self.updates.append({**row, "cleaned": True})
                continue
            row["english_title"] = self.normalizeTitle(row.get("english_title") or "")
            row["hebrew_title"] = (row.get("hebrew_title") or "").lower()
            if self.removeBadTitle(row.get("english_title")):
                self.delete_these.append(row[self.PRIMARY_KEY])
            elif self.removeRussianHebrewTitle(row.get("hebrew_title")):
                self.delete_these.append(row[self.PRIMARY_KEY])
            self.updates.append({"id": row["id"], "english_title": row["english_title"], "hebrew_title": row.get("hebrew_title"), "cleaned": True})

        self.upsertUpdates(self.MAIN_TABLE_NAME, refresh=False)
        self.deleteTheseRows(self.MAIN_TABLE_NAME, refresh=False)
        self.dedupeAllSoons(self.MAIN_TABLE_NAME)

        groups, fuzzy_cache = defaultdict(list), {}
        for row in self.main_table_rows:
            canon_eng = self.fuzzy_key(row["english_title"], cache=fuzzy_cache)
            canon_heb = self.fuzzy_key(row["hebrew_title"], cache=fuzzy_cache)
            groups[(self.clean_str(row.get("snapshot_id")).strip(), canon_eng, canon_heb)].append(row)

        for _, rows in groups.items():
            if len(rows) <= 1:
                continue
            winner = self.choosePreferredComingSoonRow(rows)
            winner_id = winner[self.PRIMARY_KEY]
            if not winner.get("hebrew_poster_link"):
                poster_link = next((row["hebrew_poster_link"] for row in rows if row.get("hebrew_poster_link")), None)
                if poster_link:
                    self.updates.append({self.PRIMARY_KEY: winner_id, "hebrew_poster_link": poster_link})

            for r in rows:
                if r[self.PRIMARY_KEY] != winner_id:
                    self.delete_these.append(r[self.PRIMARY_KEY])

        self.upsertUpdates(self.MAIN_TABLE_NAME, refresh=False, addRunIdCol=False)
        self.deleteTheseRows(self.MAIN_TABLE_NAME, refresh=False)
        self.dedupeAllSoons(self.MAIN_TABLE_NAME, refresh=False)
