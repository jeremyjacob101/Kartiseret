import os
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

from backend.dataflow import backfill_catalog_artwork as backfill
from backend.dataflow.utils.ArtworkStorage import VARIANTS


class ArtworkBackfillTests(unittest.TestCase):
    def test_cli_selects_development_profile_before_creating_clients(self):
        env = {
            "DEV_SUPABASE_URL": "https://jbydpmjjptwevyijarzl.supabase.co",
            "DEV_SUPABASE_SERVICE_ROLE_KEY": "dev-secret",
            "PROD_SUPABASE_URL": "https://gsdrcyrduxbrxgsvhxvr.supabase.co",
            "PROD_SUPABASE_SERVICE_ROLE_KEY": "prod-secret",
            "R2_ACCOUNT_ID": "a" * 32,
            "DEV_D1_DATABASE_ID": "dbace3cc-386d-42f4-8ab9-0863f17adcfc",
            "DEV_D1_API_TOKEN": "development-d1-worker-secret-for-test-only",
            "DEV_RUN_ARTIFACTS_R2_BUCKET": "kartiseret-run-artifacts-dev",
            "DEV_RUN_ARTIFACTS_R2_ACCESS_KEY_ID": "dev-artifact-access",
            "DEV_RUN_ARTIFACTS_R2_SECRET_ACCESS_KEY": "dev-artifact-secret",
        }
        with patch.dict(os.environ, env, clear=True), patch.object(backfill, "load_dotenv"), patch(
            "sys.argv", ["backfill", "--target", "development", "--backfill"]
        ), patch.object(backfill, "build_clients", return_value=(Mock(), Mock())) as clients, patch.object(
            backfill, "run_backfill", return_value={}
        ):
            backfill.main()
            self.assertEqual(os.environ["SUPABASE_URL"], env["DEV_SUPABASE_URL"])
            self.assertEqual(os.environ["SUPABASE_SERVICE_ROLE_KEY"], "dev-secret")
            clients.assert_called_once()

    def test_cli_rejects_mismatched_profile_before_creating_clients(self):
        env = {
            "DEV_SUPABASE_URL": "https://gsdrcyrduxbrxgsvhxvr.supabase.co",
            "DEV_SUPABASE_SERVICE_ROLE_KEY": "dev-secret",
        }
        with patch.dict(os.environ, env, clear=True), patch.object(backfill, "load_dotenv"), patch(
            "sys.argv", ["backfill", "--target", "development", "--backfill"]
        ), patch.object(backfill, "build_clients") as clients:
            with self.assertRaises(ValueError):
                backfill.main()
            clients.assert_not_called()

    def test_tmdb_path_accepts_only_clean_tmdb_image_urls(self):
        self.assertEqual(
            backfill.tmdb_path("https://image.tmdb.org/t/p/w500/poster_1.jpg"),
            "/poster_1.jpg",
        )
        for value in (
            "http://image.tmdb.org/t/p/w500/a.jpg",
            "https://image.tmdb.org.attacker.test/t/p/w500/a.jpg",
            "https://user@image.tmdb.org/t/p/w500/a.jpg",
            "https://image.tmdb.org:444/t/p/w500/a.jpg",
            "https://image.tmdb.org/t/p/original/a.jpg?redirect=1",
            "https://image.tmdb.org/t/p/w500/a.svg",
            None,
        ):
            with self.subTest(value=value):
                self.assertIsNone(backfill.tmdb_path(value))

    def test_legacy_retained_scan_only_falls_back_before_first_page(self):
        class MissingColumn(Exception):
            code = "42703"

        missing = MissingColumn("column retained_movie_pages.he_poster_path does not exist")
        def rows(client, table, columns):
            if table != "retained_movie_pages":
                return []
            if columns == "tmdb_id,poster_path":
                return [{"poster_path": f"/api/images/v1/poster/{'a' * 64}/342.webp"}]
            raise missing

        with patch.object(backfill, "each_row", side_effect=rows):
            self.assertEqual(len(backfill.referenced_keys(Mock())), len(VARIANTS["poster"]))

        def interrupted(*args):
            yield {}
            raise missing

        with patch.object(backfill, "_catalog_rows", side_effect=interrupted):
            with self.assertRaises(MissingColumn):
                list(backfill._reference_rows(Mock(), "retained_movie_pages", "columns", None))

    def test_reference_check_covers_every_variant_and_deduplicates_shared_art(self):
        poster = f"https://seret.site/api/images/v1/poster/{'a' * 64}/342.webp"
        backdrop = f"/api/images/v1/backdrop/{'b' * 64}/1280.webp"
        by_table = {
            "finalMovies": [{"en_poster": poster, "backdrop": None}],
            "finalThequeMovies": [{"en_poster": poster, "backdrop": backdrop}],
            "finalSoons": [{"he_poster": f"https://img.seret.site/artwork/v1/poster/{'d' * 64}/240.webp"}],
            "retained_movie_pages": [{"he_poster_path": f"/api/images/v1/poster/{'e' * 64}/342.webp",
                                     "backdrop_path": f"/api/images/v1/backdrop/{'f' * 64}/1280.webp",
                                     "poster_path": f"/api/images/v1/poster/{'c' * 64}/342.webp"}],
        }
        with patch.object(
            backfill, "each_row", side_effect=lambda _client, table, _columns: iter(by_table[table])
        ):
            keys = backfill.referenced_keys(Mock())

        self.assertEqual(
            keys,
            {
                *(f"artwork/v1/poster/{'a' * 64}/{width}.webp" for width in backfill.VARIANTS["poster"]),
                *(f"artwork/v1/poster/{'d' * 64}/{width}.webp" for width in backfill.VARIANTS["poster"]),
                *(f"artwork/v1/poster/{'e' * 64}/{width}.webp" for width in backfill.VARIANTS["poster"]),
                *(f"artwork/v1/backdrop/{'f' * 64}/{width}.webp" for width in backfill.VARIANTS["backdrop"]),
                *(f"artwork/v1/poster/{'c' * 64}/{width}.webp" for width in backfill.VARIANTS["poster"]),
                *(f"artwork/v1/backdrop/{'b' * 64}/{width}.webp" for width in backfill.VARIANTS["backdrop"]),
            },
        )

    def test_poster_variant_backfill_resumes_and_only_touches_referenced_missing_sizes(self):
        digest = "a" * 64
        prefix = f"artwork/v1/poster/{digest}"
        live = {f"{prefix}/{width}.webp" for width in VARIANTS["poster"]}
        stored = [
            {"Key": f"{prefix}/780.webp"},
            {"Key": f"{prefix}/240.webp"},
            {"Key": f"artwork/v1/poster/{'b' * 64}/780.webp"},
        ]
        storage = Mock()
        storage.client.get_paginator.return_value.paginate.return_value = [{"Contents": stored}]
        with patch.object(backfill, "referenced_keys", return_value=live):
            dry_run = backfill.run_poster_variant_backfill(Mock(), storage, apply=False)
            storage.backfill_poster_variants.assert_not_called()
            applied = backfill.run_poster_variant_backfill(Mock(), storage, apply=True, limit=1)
            stored.append({"Key": f"{prefix}/300.webp"})
            verified = backfill.run_poster_variant_backfill(Mock(), storage, apply=False)
        storage.backfill_poster_variants.assert_called_once_with(digest, [300], lease_guard=None)
        self.assertEqual(dry_run["remaining_posters"], 1)
        self.assertEqual(applied["uploads"], 1)
        self.assertEqual(verified["remaining_posters"], 0)

    def test_poster_variant_backfill_fails_when_the_source_is_missing(self):
        storage = Mock()
        storage.client.get_paginator.return_value.paginate.return_value = [{}]
        live = {f"artwork/v1/poster/{'a' * 64}/{width}.webp" for width in VARIANTS["poster"]}
        with patch.object(backfill, "referenced_keys", return_value=live):
            with self.assertRaisesRegex(RuntimeError, "Missing source poster"):
                backfill.run_poster_variant_backfill(Mock(), storage, apply=True)
        storage.backfill_poster_variants.assert_not_called()

    def test_reference_scan_rejects_null_or_incomplete_supabase_pages(self):
        query = Mock()
        query.select.return_value = query
        query.order.return_value = query
        query.range.return_value = query
        query.execute.return_value = SimpleNamespace(data=None)
        client = Mock()
        client.table.return_value = query
        with self.assertRaisesRegex(RuntimeError, "incomplete row data"):
            list(backfill.each_row(client, "finalMovies", "tmdb_id,en_poster,backdrop"))

        query.execute.return_value = SimpleNamespace(data=[{"tmdb_id": 42, "en_poster": None}])
        with self.assertRaisesRegex(RuntimeError, "malformed or incomplete rows"):
            list(backfill.each_row(client, "finalMovies", "tmdb_id,en_poster,backdrop"))

    def test_dry_run_does_not_upload_or_update_and_apply_is_resumable(self):
        row = {
            "tmdb_id": 42,
            "en_poster": "https://image.tmdb.org/t/p/w500/poster.jpg",
            "backdrop": "https://image.tmdb.org/t/p/w1280/backdrop.jpg",
        }
        client = Mock()
        update_query = Mock()
        update_query.eq.return_value = update_query
        update_query.select.return_value = update_query
        update_query.execute.return_value.data = [{"tmdb_id": 42}]
        client.table.return_value.update.return_value = update_query
        image_storage = Mock()
        image_storage.store.side_effect = lambda kind, path: SimpleNamespace(
            source_path=path,
            url=f"https://seret.site/api/images/v1/{kind}/{'c' * 64}/{342 if kind == 'poster' else 1280}.webp",
            variants=tuple((width, f"https://seret.site/api/images/v1/{kind}/{'c' * 64}/{width}.webp") for width in VARIANTS[kind]),
        )

        with patch.object(
            backfill,
            "each_row",
            side_effect=lambda _client, table, _columns: iter([row] if table == "finalMovies" else []),
        ):
            dry_counts = backfill.run_backfill(client, image_storage, apply=False)
        self.assertEqual(dry_counts, {"scanned": 1, "updated": 1, "unchanged": 0, "failed": 0})
        image_storage.store.assert_not_called()
        client.table.return_value.update.assert_not_called()

        with patch.object(
            backfill,
            "each_row",
            side_effect=lambda _client, table, _columns: iter([row] if table == "finalMovies" else []),
        ):
            applied = backfill.run_backfill(client, image_storage, apply=True)
        self.assertEqual(applied["updated"], 1)
        self.assertEqual(image_storage.store.call_count, 2)
        updated = client.table.return_value.update.call_args.args[0]
        self.assertTrue(updated["en_poster"].startswith("https://seret.site/api/images/"))
        self.assertTrue(updated["backdrop"].startswith("https://seret.site/api/images/"))

        row.update(updated)
        image_storage.store.reset_mock()
        with patch.object(
            backfill,
            "each_row",
            side_effect=lambda _client, table, _columns: iter([row] if table == "finalMovies" else []),
        ):
            resumed = backfill.run_backfill(client, image_storage, apply=True)
        self.assertEqual(resumed["unchanged"], 1)
        self.assertEqual(resumed["updated"], 0)
        image_storage.store.assert_not_called()

    def test_failed_variant_keeps_database_url_for_retry(self):
        row = {
            "tmdb_id": 42,
            "en_poster": "https://image.tmdb.org/t/p/w500/old.jpg",
            "backdrop": "https://image.tmdb.org/t/p/w1280/old-backdrop.jpg",
        }
        client = Mock()
        client.table.return_value.update.return_value.eq.return_value.select.return_value.execute.return_value.data = [{"tmdb_id": 42}]
        image_storage = Mock()
        image_storage.store.side_effect = [
            SimpleNamespace(source_path="/old.jpg", url="https://seret.site/api/images/poster/new", variants=((342, "https://seret.site/api/images/poster/new"),)),
            RuntimeError("upload interrupted"),
        ]
        with patch.object(
            backfill,
            "each_row",
            side_effect=lambda _client, table, _columns: iter([row] if table == "finalMovies" else []),
        ):
            counts = backfill.run_backfill(client, image_storage, apply=True)
        self.assertEqual(counts["failed"], 1)
        self.assertEqual(counts["updated"], 1)
        published = client.table.return_value.update.call_args.args[0]
        self.assertIn("en_poster", published)
        self.assertNotIn("backdrop", published)

    def test_r2_budget_failure_is_not_swallowed_as_a_failed_variant(self):
        from backend.utils.log.r2_budget import R2BudgetExceeded

        row = {
            "tmdb_id": 42,
            "en_poster": "https://image.tmdb.org/t/p/w500/poster.jpg",
            "backdrop": None,
        }
        storage = Mock()
        storage.store.side_effect = R2BudgetExceeded("Class A budget reached")
        with patch.object(
            backfill,
            "each_row",
            side_effect=lambda _client, table, _columns: iter([row] if table == "finalMovies" else []),
        ):
            with self.assertRaisesRegex(R2BudgetExceeded, "Class A budget reached"):
                backfill.run_backfill(Mock(), storage, apply=True)

    def test_rollback_uses_the_persisted_source_identity(self):
        row = {
            "tmdb_id": 42,
            "en_poster": f"https://seret.site/api/images/v1/poster/{'a' * 64}/342.webp",
            "backdrop": f"https://seret.site/api/images/v1/backdrop/{'b' * 64}/1280.webp",
            "provider_freshness": {
                "artwork": {
                    "poster": {"processing_version": "v1", "source_path": "/poster.jpg"},
                    "backdrop": {"processing_version": "v1", "source_path": "/backdrop.jpg"},
                },
            },
        }
        client = Mock()
        query = Mock()
        query.eq.return_value = query
        query.select.return_value = query
        query.execute.return_value.data = [{"tmdb_id": 42}]
        client.table.return_value.update.return_value = query
        with patch.object(
            backfill,
            "each_row",
            side_effect=lambda _client, table, _columns: iter([row] if table == "finalMovies" else []),
        ):
            preview = backfill.run_rollback(client, apply=False)
        self.assertEqual(preview["restored"], 1)
        client.table.return_value.update.assert_not_called()

        with patch.object(
            backfill,
            "each_row",
            side_effect=lambda _client, table, _columns: iter([row] if table == "finalMovies" else []),
        ):
            result = backfill.run_rollback(client, apply=True)
        self.assertEqual(result["restored"], 1)
        restored = client.table.return_value.update.call_args.args[0]
        self.assertEqual(restored["en_poster"], "https://image.tmdb.org/t/p/w342/poster.jpg")
        self.assertEqual(restored["backdrop"], "https://image.tmdb.org/t/p/w1280/backdrop.jpg")

    def test_cleanup_never_splits_a_poster_set_across_pages_or_batches(self):
        prefix = "artwork/v1/poster/" + "9" * 64 + "/"
        now = datetime.now(timezone.utc)
        old, recent = now - timedelta(days=40), now - timedelta(days=10)
        keys = [prefix + f"{w}.webp" for w in VARIANTS["poster"]] + [prefix + "complete"]
        for case in ("mixed-age", "pinned", "small-batch", "live", "expired"):
            with self.subTest(case=case):
                storage = Mock()
                storage.client.delete_objects.return_value = {}
                objects = [
                    {"Key": key, "LastModified": recent if case == "mixed-age"
                     and key.endswith(("240.webp", "300.webp", "complete")) else old}
                    for key in keys
                ]
                storage.client.get_paginator.return_value.paginate.return_value = [
                    {"Contents": objects[:2]}, {"Contents": objects[2:]},
                ]
                live = {keys[0]} if case == "live" else set()
                with patch.object(backfill, "referenced_keys", return_value=live):
                    result = backfill.run_cleanup(
                        Mock(), storage, apply=True, max_deletes=5 if case == "small-batch" else 6,
                        retain_object=lambda key: case == "pinned" and key == keys[-1],
                    )
                if case == "expired":
                    self.assertEqual(result["deleted"], 6)
                    self.assertEqual(set(result["sample_keys"]), set(keys))
                else:
                    self.assertEqual(result["deleted"], 0, result["sample_keys"])
                    storage.client.delete_objects.assert_not_called()

    def test_cleanup_logs_each_result_even_on_partial_failure(self):
        storage = Mock()
        prefix = "artwork/v1/poster/" + "a" * 64 + "/"
        keys = [prefix + name for name in ("185.webp", "complete")]
        old = datetime.now(timezone.utc) - timedelta(days=40)
        storage.client.get_paginator.return_value.paginate.return_value = [
            {"Contents": [{"Key": key, "LastModified": old} for key in keys]},
        ]
        storage.client.delete_objects.return_value = {"Errors": [{"Key": keys[1]}]}
        with patch.object(backfill, "referenced_keys", return_value=set()), patch("builtins.print") as output:
            with self.assertRaisesRegex(RuntimeError, "did not confirm"):
                backfill.run_cleanup(Mock(), storage, apply=True)
        output.assert_any_call(f"artwork_cleanup deleted={keys[0]}", flush=True)
        output.assert_any_call(f"artwork_cleanup failed={keys[1]}", flush=True)

    def test_cleanup_respects_shared_refs_and_grace_with_bounded_batches(self):
        live_hash = "a" * 64
        old = datetime.now(timezone.utc) - timedelta(days=31)
        recent = datetime.now(timezone.utc) - timedelta(days=2)
        dead_hash = "d" * 64
        fresh_hash = "f" * 64
        storage = Mock()
        storage.bucket = "dev"
        storage.client.delete_objects.return_value = {}
        storage.client.get_paginator.return_value.paginate.return_value = [
            {"Contents": [
                {"Key": f"artwork/v1/poster/{live_hash}/185.webp", "LastModified": old},
                {"Key": f"artwork/v1/poster/{live_hash}/complete", "LastModified": old},
                {"Key": f"artwork/v1/backdrop/{dead_hash}/complete", "LastModified": old},
                {"Key": f"artwork/v1/backdrop/{dead_hash}/780.webp", "LastModified": old},
                {"Key": f"artwork/v1/backdrop/{fresh_hash}/complete", "LastModified": recent},
            ]},
        ]
        client = Mock()
        live_keys = {
            f"artwork/v1/poster/{live_hash}/{width}.webp"
            for width in backfill.VARIANTS["poster"]
        }
        with patch.object(backfill, "referenced_keys", return_value=live_keys):
            result = backfill.run_cleanup(client, storage, apply=False)
            applied = backfill.run_cleanup(client, storage, apply=True)

        self.assertEqual(result["eligible_objects"], 2)
        self.assertEqual(applied["deleted"], 2)
        deleted = [row["Key"] for row in storage.client.delete_objects.call_args.kwargs["Delete"]["Objects"]]
        self.assertEqual(set(deleted), {
            f"artwork/v1/backdrop/{dead_hash}/complete",
            f"artwork/v1/backdrop/{dead_hash}/780.webp",
        })

    def test_cleanup_aborts_before_deletion_when_shared_lease_is_lost(self):
        storage = Mock()
        storage.bucket = "dev"
        storage.client.get_paginator.return_value.paginate.return_value = [{
            "Contents": [{
                "Key": f"artwork/v1/poster/{'d' * 64}/185.webp",
                "LastModified": datetime.now(timezone.utc) - timedelta(days=31),
            }],
        }]
        with patch.object(backfill, "referenced_keys", return_value=set()):
            with self.assertRaisesRegex(RuntimeError, "active"):
                backfill.run_cleanup(Mock(), storage, apply=True, lease_guard=lambda: (_ for _ in ()).throw(RuntimeError("active")))
        storage.client.delete_objects.assert_not_called()

    def test_malformed_r2_catalog_reference_aborts_before_listing_or_deletion(self):
        client = Mock()

        def rows(_client, table, _columns):
            return iter([{"en_poster": "/api/images/v1/poster/not-a-digest/342.webp"}] if table == "finalMovies" else [])

        with patch.object(backfill, "each_row", side_effect=rows):
            with self.assertRaisesRegex(RuntimeError, "malformed R2 URL"):
                backfill.referenced_keys(client)

    def test_production_detection_is_read_only_guard(self):
        self.assertTrue(backfill.is_production(f"https://{backfill.PRODUCTION_PROJECT_REF}.supabase.co"))
        self.assertFalse(backfill.is_production("https://jbydpmjjptwevyijarzl.supabase.co"))


if __name__ == "__main__":
    unittest.main()
