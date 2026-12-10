import base64
from io import BytesIO
from contextlib import nullcontext
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
import unittest
import sys
from unittest.mock import Mock, patch

from backend.dataflow.BaseDataflow import BaseDataflow
from backend.dataflow import social_previews
from backend.utils.log.r2_budget import R2BudgetExceeded


FINGERPRINT = "a" * 64
JPEG = b"\xff\xd8\xff\xd9"
CARD = {
    "tmdbId": "42",
    "title": "A Movie",
    "posterUrl": "https://image.tmdb.org/t/p/w342/a.jpg",
    "backdropUrl": "https://image.tmdb.org/t/p/w1280/b.jpg",
    "isComingSoon": False,
    "year": 2026,
    "releaseDate": None,
    "runtime": 110,
    "genres": ["Drama"],
    "imdbRating": 7.5,
    "rtCriticRating": None,
    "rtCriticVotes": None,
    "rtAudienceRating": None,
    "rtAudienceVotes": None,
    "lbRating": None,
}
ROW = {
    "tmdb_id": 42,
    "social_preview_fingerprint": None,
    "solo_update": False,
}


class FakeWorker:
    def __init__(self, current_fingerprint=FINGERPRINT, *, card_data=CARD):
        self.current_fingerprint = current_fingerprint
        self.card_data = card_data
        self.closed = False
        self.requests = []

    def request(self, message):
        self.requests.append(message)
        if message["op"] == "fingerprint":
            fingerprint = (
                self.current_fingerprint
                if not message["record"].get("changed_during_render")
                else "b" * 64
            )
            return {"fingerprint": fingerprint, "data": self.card_data}
        return {"jpeg": base64.b64encode(JPEG).decode("ascii")}

    def close(self):
        self.closed = True


class MissingObject(Exception):
    response = {"Error": {"Code": "404"}}


class FakeR2:
    def __init__(self):
        self.objects = {}
        self.put_calls = []

    def head_object(self, *, Bucket, Key):
        obj = self.objects.get(Key)
        if obj is None:
            raise MissingObject()
        return {
            "ContentType": obj["ContentType"],
            "ContentLength": len(obj["Body"]),
        }

    def put_object(self, **kwargs):
        self.put_calls.append(kwargs)
        self.objects[kwargs["Key"]] = kwargs

    def get_object(self, **_kwargs):
        return {"Body": BytesIO(b"fake webp"), "ContentType": "image/webp"}


class SocialPreviewTests(unittest.TestCase):
    def test_lease_loss_stops_preview_refresh(self):
        from backend.utils.log.cloudflare_storage import LeaseLostError

        client = self.make_client()
        r2 = FakeR2()
        r2.put_object = Mock(side_effect=LeaseLostError("lease lost"))
        with self.assertRaises(LeaseLostError):
            self.refresh(client, r2, FakeWorker())

    def test_installed_supabase_update_builder_supports_direct_execute(self):
        from supabase import create_client

        update = create_client("https://example.supabase.co", "test").table("movies").update({"social_preview_fingerprint": FINGERPRINT})
        self.assertTrue(callable(update.execute))

    def test_cli_apply_distinguishes_development_and_production(self):
        selected = {"SUPABASE_URL": "https://example.supabase.co", "SUPABASE_SERVICE_ROLE_KEY": "test"}
        for target in ("development", "production"):
            with self.subTest(target=target), patch.object(sys, "argv", ["social_previews", "--target", target, "--apply"]), patch("dotenv.load_dotenv"), patch.object(social_previews, "resolve_target_environment", return_value=selected), patch.object(social_previews.ArtworkStorage, "from_environment", return_value=object()), patch("backend.utils.log.job_lease.create_client", return_value=object()), patch.object(social_previews, "refresh_social_previews", return_value={}), patch("backend.utils.log.shared_cleanup.maintenance_lease", return_value=nullcontext((Mock(), "token"))):
                if target == "development":
                    social_previews.main()
                else:
                    with self.assertRaises(SystemExit):
                        social_previews.main()

    def test_backdrop_can_supply_missing_poster(self):
        digest = "a" * 64
        url = f"https://seret.site/api/images/v1/backdrop/{digest}/780.webp"
        r2 = FakeR2()
        storage = SimpleNamespace(client=r2, bucket="dev")
        with patch.dict("os.environ", {"R2_IMAGE_ORIGIN": "https://seret.site"}):
            poster, backdrop = social_previews._card_sources(
                storage, {"posterUrl": url, "backdropUrl": url}
            )
        self.assertEqual(poster, b"fake webp")
        self.assertEqual(backdrop, poster)

    def test_missing_r2_poster_still_renders_with_the_backdrop(self):
        data = {
            **CARD,
            "posterUrl": f"https://seret.site/api/images/v1/poster/{'a' * 64}/342.webp",
            "backdropUrl": f"https://seret.site/api/images/v1/backdrop/{'b' * 64}/1280.webp",
        }
        r2 = FakeR2()
        get_object = r2.get_object

        def get_artwork(**kwargs):
            if kwargs["Key"].startswith("artwork/v1/poster/"):
                raise MissingObject()
            return get_object(**kwargs)

        r2.get_object = get_artwork
        storage = SimpleNamespace(client=r2, bucket="dev")
        worker = FakeWorker(card_data=data)
        with patch.object(
            social_previews,
            "each_row",
            side_effect=lambda _client, table, _columns: iter([ROW] if table == "finalMovies" else []),
        ):
            stats = social_previews.refresh_social_previews(
                self.make_client(), storage, worker=worker
            )

        self.assertEqual((stats["updated"], stats["failed"]), (1, 0))
        render = next(request for request in worker.requests if request["op"] == "render")
        self.assertIsNone(render["posterSource"])
        self.assertEqual(base64.b64decode(render["backdropSource"]), b"fake webp")

        with self.assertRaises(social_previews.MissingArtworkVariant):
            social_previews._card_sources(storage, {**data, "backdropUrl": ""})

        r2.get_object = Mock(side_effect=PermissionError("denied"))
        with self.assertRaises(PermissionError):
            social_previews._card_sources(storage, data)

    def make_client(self, current_row=None):
        current_row = current_row or ROW
        client = Mock()
        table = Mock()
        read = Mock()
        read.eq.return_value = read
        read.limit.return_value = read
        read.execute.return_value.data = [current_row]
        table.select.return_value = read
        write = Mock()
        write.eq.return_value = write
        write.is_.return_value = write
        write.select.return_value = write
        write.execute.return_value.data = [{"tmdb_id": 42}]
        table.update.return_value = write
        client.table.return_value = table
        return client

    def refresh(self, client, r2, worker, *, row=ROW, **kwargs):
        storage = SimpleNamespace(client=r2, bucket="dev")
        with patch.object(
            social_previews,
            "each_row",
            side_effect=lambda _client, table, _columns: iter(
                [row] if table == "finalMovies" else []
            ),
        ), patch.object(
            social_previews,
            "_card_sources",
            return_value=(b"poster", b"backdrop"),
        ):
            return social_previews.refresh_social_previews(
                client, storage, worker=worker, **kwargs
            )

    def test_dry_run_identifies_stale_card_without_writes(self):
        client = self.make_client()
        r2 = FakeR2()
        worker = FakeWorker()

        result = self.refresh(client, r2, worker, dry_run=True)

        self.assertEqual(result["pending"], 1)
        self.assertEqual(result["updated"], 0)
        self.assertFalse(r2.put_calls)
        client.table.return_value.update.assert_not_called()

    def test_upload_verifies_before_publishing_pointer_and_reruns_are_unchanged(self):
        client = self.make_client()
        r2 = FakeR2()
        worker = FakeWorker()
        storage = SimpleNamespace(client=r2, bucket="dev")
        ordered = []
        original_put = r2.put_object

        def put_then_record(**kwargs):
            ordered.append("upload")
            original_put(**kwargs)

        update_query = client.table.return_value.update.return_value

        def record_pointer_update(_value):
            ordered.append("pointer")
            return update_query

        client.table.return_value.update.side_effect = record_pointer_update
        r2.put_object = put_then_record

        with patch.object(
            social_previews,
            "each_row",
            side_effect=lambda _client, table, _columns: iter(
                [ROW] if table == "finalMovies" else []
            ),
        ), patch.object(social_previews, "_card_sources", return_value=(b"poster", b"backdrop")):
            result = social_previews.refresh_social_previews(
                client, storage, worker=worker
            )

        self.assertEqual(result["updated"], 1)
        self.assertEqual(result["pending"], 0)
        self.assertEqual(ordered, ["upload", "pointer"])
        upload = r2.objects[f"social/v1/{FINGERPRINT}/card.jpg"]
        self.assertEqual(upload["Body"], JPEG)
        self.assertEqual(upload["ContentType"], "image/jpeg")
        self.assertIn("immutable", upload["CacheControl"])

        unchanged_row = {**ROW, "social_preview_fingerprint": FINGERPRINT}
        client2 = self.make_client(unchanged_row)
        r2_existing = FakeR2()
        r2_existing.objects[f"social/v1/{FINGERPRINT}/card.jpg"] = upload
        worker2 = FakeWorker()
        result2 = self.refresh(client2, r2_existing, worker2, row=unchanged_row)
        self.assertEqual(result2["unchanged"], 1)
        self.assertEqual(result2["updated"], 0)
        self.assertEqual(result2["pending"], 0)
        self.assertEqual(worker2.requests[0]["op"], "fingerprint")

    def test_archived_card_survives_catalog_removal_and_reuses_across_categories(self):
        from dataflow_database import DB

        live = {**ROW, "release_year": 1900, "social_preview_fingerprint": FINGERPRINT}
        client = DB({"finalMovies": [live]})
        r2 = FakeR2()
        r2.objects[f"social/v1/{FINGERPRINT}/card.jpg"] = {
            "Body": JPEG,
            "ContentType": "image/jpeg",
        }
        worker = FakeWorker(current_fingerprint="b" * 64)
        self.assertEqual(self.refresh(client, r2, worker, row=live)["unchanged"], 1)
        client.tables["finalMovies"].clear()
        client.tables["finalSoons"] = [{**ROW, "release_year": 1900, "id": 9}]
        storage = SimpleNamespace(client=r2, bucket="dev")
        with patch.object(
            social_previews, "each_row",
            side_effect=lambda _client, table, _columns: iter(client.tables.get(table, [])),
        ):
            result = social_previews.refresh_social_previews(client, storage, worker=worker)
        self.assertEqual(result["updated"], 1)
        self.assertEqual(client.tables["finalSoons"][0]["social_preview_fingerprint"], FINGERPRINT)
        self.assertEqual(worker.requests, [])
        self.assertEqual(r2.put_calls, [])

    def test_first_archived_card_renders_and_is_saved_for_later_use(self):
        from dataflow_database import DB

        row = {**ROW, "release_year": 1900}
        client = DB({"finalMovies": [row]})
        worker = FakeWorker()
        r2 = FakeR2()
        self.assertEqual(self.refresh(client, r2, worker, row=row)["updated"], 1)
        self.assertTrue(worker.requests[0]["archived"])
        self.assertEqual(len(r2.put_calls), 1)
        self.assertEqual(client.tables[social_previews.ARCHIVED_CARDS_TABLE][0]["social_preview_fingerprint"], FINGERPRINT)

    def test_r2_budget_failure_is_not_swallowed_by_best_effort_refresh(self):
        from backend.utils.log.r2_budget import R2BudgetExceeded

        client = self.make_client()
        r2 = FakeR2()
        r2.put_object = Mock(side_effect=R2BudgetExceeded("Class B budget reached"))
        with self.assertRaisesRegex(R2BudgetExceeded, "Class B budget reached"):
            self.refresh(client, r2, FakeWorker())

    def test_configured_social_hook_propagates_budget_exhaustion(self):
        from backend.utils.log.r2_budget import R2BudgetExceeded

        with patch.object(social_previews.ArtworkStorage, "from_environment", return_value=object()), patch(
            "backend.utils.log.job_lease.create_client", return_value=object()
        ), patch.object(
            social_previews,
            "refresh_social_previews",
            side_effect=R2BudgetExceeded("Class B budget reached"),
        ):
            with self.assertRaisesRegex(R2BudgetExceeded, "Class B budget reached"):
                social_previews.refresh_configured_social_previews()

    def test_failed_replacement_upload_keeps_the_existing_pointer_and_retries(self):
        previous_fingerprint = "c" * 64
        row = {**ROW, "social_preview_fingerprint": previous_fingerprint}
        client = self.make_client(row)
        r2 = FakeR2()
        r2.put_object = Mock(side_effect=RuntimeError("temporary R2 failure"))

        first = self.refresh(client, r2, FakeWorker(), row=row)

        self.assertEqual(first["failed"], 1)
        self.assertEqual(first["pending"], 1)
        client.table.return_value.update.assert_not_called()

        retry_client = self.make_client(row)
        retry_r2 = FakeR2()
        retried = self.refresh(retry_client, retry_r2, FakeWorker(), row=row)

        self.assertEqual(retried["updated"], 1)
        self.assertEqual(retried["pending"], 0)
        self.assertEqual(
            retry_client.table.return_value.update.call_args.args[0],
            {"social_preview_fingerprint": FINGERPRINT},
        )
        self.assertIn(f"social/v1/{FINGERPRINT}/card.jpg", retry_r2.objects)

    def test_r2_budget_exhaustion_is_not_swallowed_by_best_effort_refresh(self):
        client = self.make_client()
        r2 = FakeR2()
        r2.put_object = Mock(side_effect=R2BudgetExceeded("Class A budget reached"))
        with self.assertRaises(R2BudgetExceeded):
            self.refresh(client, r2, FakeWorker())

    def test_configured_social_hook_propagates_budget_exhaustion(self):
        with patch.object(social_previews.ArtworkStorage, "from_environment", return_value=object()), patch(
            "backend.utils.log.job_lease.create_client", return_value=object()
        ), patch.object(
            social_previews, "refresh_social_previews", side_effect=R2BudgetExceeded("Class B budget reached")
        ):
            with self.assertRaises(R2BudgetExceeded):
                social_previews.refresh_configured_social_previews()

    def test_categories_with_the_same_card_fingerprint_share_one_r2_object(self):
        client = self.make_client()
        r2 = FakeR2()
        storage = SimpleNamespace(client=r2, bucket="dev")
        worker = FakeWorker()

        with patch.object(
            social_previews,
            "each_row",
            side_effect=lambda _client, table, _columns: iter(
                [ROW] if table in {"finalMovies", "finalThequeMovies"} else []
            ),
        ), patch.object(
            social_previews,
            "_card_sources",
            return_value=(b"poster", b"backdrop"),
        ):
            result = social_previews.refresh_social_previews(
                client, storage, worker=worker
            )

        self.assertEqual(result["updated"], 2)
        self.assertEqual(result["pending"], 0)
        self.assertEqual(len(r2.put_calls), 1)
        self.assertIn(f"social/v1/{FINGERPRINT}/card.jpg", r2.objects)

    def test_source_change_during_render_never_publishes_a_stale_fingerprint(self):
        client = self.make_client({**ROW, "changed_during_render": True})
        r2 = FakeR2()
        worker = FakeWorker()

        result = self.refresh(client, r2, worker)

        self.assertEqual(result["stale"], 1)
        self.assertEqual(result["pending"], 1)
        client.table.return_value.update.assert_not_called()
        self.assertIn(f"social/v1/{FINGERPRINT}/card.jpg", r2.objects)

    def test_cleanup_keeps_live_and_recent_cards_and_deletes_only_old_orphans(self):
        old = datetime.now(timezone.utc) - timedelta(days=31)
        recent = datetime.now(timezone.utc) - timedelta(days=1)
        live, orphan, fresh, archived = (digit * 64 for digit in "abcd")
        r2 = Mock()
        r2.delete_objects.return_value = {}
        r2.get_paginator.return_value.paginate.return_value = [{"Contents": [
            {"Key": f"social/v1/{live}/card.jpg", "LastModified": old},
            {"Key": f"social/v1/{orphan}/card.jpg", "LastModified": old},
            {"Key": f"social/v1/{archived}/card.jpg", "LastModified": old},
            {"Key": f"social/v1/{fresh}/card.jpg", "LastModified": recent},
        ]}]
        rows = {
            "finalMovies": [{"social_preview_fingerprint": live}],
            "finalSoons": [],
            "finalThequeMovies": [],
            social_previews.ARCHIVED_CARDS_TABLE: [{"tmdb_id": 51, "social_preview_fingerprint": archived}],
        }
        with patch.object(social_previews, "each_row", side_effect=lambda _client, table, _columns: iter(rows[table])):
            result = social_previews.cleanup_social_previews(
                Mock(), SimpleNamespace(client=r2, bucket="dev"), apply=False,
            )
            applied = social_previews.cleanup_social_previews(
                Mock(), SimpleNamespace(client=r2, bucket="dev"), apply=True,
            )
        self.assertEqual(result["live_fingerprints"], 2)
        self.assertEqual(result["eligible_objects"], 1)
        self.assertEqual(applied["deleted"], 1)
        self.assertEqual(
            r2.delete_objects.call_args.kwargs["Delete"]["Objects"],
            [{"Key": f"social/v1/{orphan}/card.jpg"}],
        )

    def test_cleanup_aborts_on_malformed_fingerprint_before_deletion(self):
        r2 = Mock()
        with patch.object(
            social_previews, "each_row",
            side_effect=lambda _client, table, _columns: iter([{"social_preview_fingerprint": "bad"}] if table == "finalMovies" else []),
        ):
            with self.assertRaisesRegex(RuntimeError, "malformed data"):
                social_previews.cleanup_social_previews(
                    Mock(), SimpleNamespace(client=r2, bucket="dev"), apply=True,
                )
        r2.delete_objects.assert_not_called()

    def test_bad_fingerprint_is_rejected_before_a_write(self):
        class InvalidWorker(FakeWorker):
            def request(self, message):
                if message["op"] == "fingerprint":
                    return {"fingerprint": "invalid", "data": CARD}
                raise AssertionError("render must not run")

        client = self.make_client()
        r2 = FakeR2()
        result = self.refresh(client, r2, InvalidWorker())
        self.assertEqual(result["failed"], 1)
        self.assertFalse(r2.put_calls)
        client.table.return_value.update.assert_not_called()

    def test_social_refresh_runs_only_after_a_standalone_catalog_commit(self):
        for owns_publication, expected_events in (
            (False, []),
            (True, ["commit", "social"]),
        ):
            events = []
            flow = SimpleNamespace(
                MAIN_TABLE_NAME="finalMovies",
                _owns_publication=owns_publication,
                _publication=SimpleNamespace(commit=lambda: events.append("commit")),
                logic=lambda: None,
                flush_summary=lambda **_kwargs: None,
                closeDataflowRequests=lambda: None,
                discardPublicationStage=lambda: None,
            )

            with patch("backend.dataflow.BaseDataflow.logSuccessfulRun"), patch(
                "backend.dataflow.social_previews.refresh_configured_social_previews",
                side_effect=lambda: events.append("social"),
            ):
                BaseDataflow.dataRun(flow)

            self.assertEqual(events, expected_events)


if __name__ == "__main__":
    unittest.main()
