import unittest
from io import BytesIO
from unittest.mock import Mock, patch

from backend.dataflow.utils.ArtworkStorage import ArtworkStorage


class Missing(Exception):
    response = {"Error": {"Code": "404"}}


class ArtworkStorageTests(unittest.TestCase):
    def setUp(self):
        self.client = Mock()
        self.session = Mock()
        self.storage = ArtworkStorage(self.client, "test-bucket", "https://images.example.test", session=self.session)

    def test_existing_manifest_reuses_all_variants_without_download(self):
        self.client.head_object.return_value = {"Metadata": {"expanded-poster-widths": "1"}}
        result = self.storage.store("poster", "/abc.jpg")
        self.assertEqual([width for width, _ in result.variants], [185, 240, 300, 342, 780])
        self.assertTrue(result.url.endswith("/342.webp"))
        self.session.get.assert_not_called()
        self.client.put_object.assert_not_called()
        self.assertEqual(self.client.head_object.call_count, 6)

    def test_legacy_manifest_fills_missing_width_before_reuse(self):
        self.client.head_object.side_effect = [{"Metadata": {}}, {}, {}, Missing(), {}, {}]
        with patch.object(self.storage, "backfill_poster_variants") as upgrade:
            result = self.storage.store("poster", "/abc.jpg")
        prefix = result.url.rsplit("/", 1)[0]
        upgrade.assert_called_once_with(prefix.rsplit("/", 1)[1], [300])
        self.assertEqual([width for width, _ in result.variants], [185, 240, 300, 342, 780])
        self.session.get.assert_not_called()
        self.assertTrue(self.client.put_object.call_args.kwargs["Key"].endswith("/complete"))

    def test_false_complete_marker_repairs_only_missing_original_sizes(self):
        from PIL import Image

        self.client.head_object.side_effect = [
            {"Metadata": {"expanded-poster-widths": "1"}}, Missing(), {}, {}, Missing(), Missing(),
        ]
        image = BytesIO()
        Image.new("RGB", (780, 1170), "blue").save(image, format="JPEG")
        response = self.session.get.return_value
        response.status_code = 200
        response.iter_content.return_value = [image.getvalue()]
        self.storage.store("poster", "/abc.jpg")
        self.session.get.assert_called_once()
        uploads = self.client.put_object.call_args_list
        self.assertEqual([call.kwargs["Key"].split("/")[-1] for call in uploads],
                         ["185.webp", "342.webp", "780.webp", "complete"])

    def test_failed_repair_never_confirms_success(self):
        self.client.head_object.side_effect = [
            {"Metadata": {"expanded-poster-widths": "1"}}, {}, {}, {}, {}, Missing(),
        ]
        self.session.get.side_effect = TimeoutError()
        with self.assertRaises(TimeoutError):
            self.storage.store("poster", "/abc.jpg")
        self.client.put_object.assert_not_called()

    def test_backfills_only_missing_width_from_largest_existing_webp(self):
        from PIL import Image

        source = BytesIO()
        Image.new("RGB", (780, 1170), "red").save(source, format="WEBP")
        source.seek(0)
        self.client.get_object.return_value = {"Body": source}
        digest = "a" * 64
        self.storage.backfill_poster_variants(digest, [300])
        self.client.get_object.assert_called_once_with(
            Bucket="test-bucket", Key=f"artwork/v1/poster/{digest}/780.webp",
        )
        self.client.put_object.assert_called_once()
        upload = self.client.put_object.call_args.kwargs
        self.assertEqual(upload["Key"], f"artwork/v1/poster/{digest}/300.webp")
        with Image.open(BytesIO(upload["Body"])) as variant:
            self.assertEqual(variant.size, (300, 450))
        self.session.get.assert_not_called()

    def test_changed_source_path_has_a_distinct_published_identity(self):
        old = self.storage.image_url("poster", "/old.jpg", 342)
        new = self.storage.image_url("poster", "/new.jpg", 342)
        self.assertNotEqual(old, new)
        self.assertNotEqual(old.split("/poster/")[1].split("/")[0], new.split("/poster/")[1].split("/")[0])

    def test_rejects_invalid_source_without_network(self):
        for path in ("https://evil.test/a.jpg", "/../a.jpg", "/a.jpg?x=1", "/a.svg"):
            with self.subTest(path=path), self.assertRaises(ValueError):
                self.storage.store("poster", path)
        self.session.get.assert_not_called()

    def test_storage_permission_error_is_not_treated_as_missing(self):
        self.client.head_object.side_effect = RuntimeError("access denied")
        with self.assertRaisesRegex(RuntimeError, "access denied"):
            self.storage.store("backdrop", "/abc.jpg")
        self.session.get.assert_not_called()

    def test_uploads_variants_before_manifest(self):
        from PIL import Image
        image = BytesIO()
        Image.new("RGB", (1000, 1500), "red").save(image, format="JPEG")
        self.client.head_object.side_effect = Missing()
        response = self.session.get.return_value
        response.status_code = 200
        response.iter_content.return_value = [image.getvalue()]
        result = self.storage.store("poster", "/abc.jpg")
        uploads = self.client.put_object.call_args_list
        self.assertEqual(len(uploads), 6)
        self.assertTrue(uploads[-1].kwargs["Key"].endswith("/complete"))
        for upload, (width, _) in zip(uploads, result.variants):
            with Image.open(BytesIO(upload.kwargs["Body"])) as variant:
                self.assertEqual(variant.width, width)
                self.assertEqual(variant.format, "WEBP")
        response.close.assert_called_once()

    def test_cinema_download_requires_portrait_and_never_follows_redirects(self):
        from PIL import Image

        self.client.head_object.side_effect = Missing()
        response = self.session.get.return_value
        response.status_code = 200
        url = "https://www.lev.co.il/uploads/film.jpg"
        image = BytesIO()
        Image.new("RGB", (300, 150)).save(image, format="JPEG")
        response.iter_content.return_value = [image.getvalue()]
        with self.assertRaisesRegex(ValueError, "portrait"):
            self.storage.store_cinema_poster("lev cinema", url)
        self.client.put_object.assert_not_called()
        self.session.get.assert_called_with(url, timeout=(5, 30), stream=True, allow_redirects=False)

        image = BytesIO()
        Image.new("RGB", (300, 450)).save(image, format="JPEG")
        response.iter_content.return_value = [image.getvalue()]
        result = self.storage.store_cinema_poster("lev cinema", url)
        self.assertEqual(result.source_path, url)
        self.assertTrue(result.url.endswith("/342.webp"))

    def test_failed_variant_upload_does_not_publish_manifest(self):
        from PIL import Image
        image = BytesIO()
        Image.new("RGB", (500, 750), "red").save(image, format="JPEG")
        self.client.head_object.side_effect = Missing()
        response = self.session.get.return_value
        response.status_code = 200
        response.iter_content.return_value = [image.getvalue()]
        self.client.put_object.side_effect = [None, RuntimeError("upload failed")]
        with self.assertRaisesRegex(RuntimeError, "upload failed"):
            self.storage.store("poster", "/abc.jpg")
        self.assertFalse(any(call.kwargs["Key"].endswith("/complete") for call in self.client.put_object.call_args_list))

    def test_failed_download_does_not_publish_manifest(self):
        self.client.head_object.side_effect = Missing()
        response = self.session.get.return_value
        response.raise_for_status.side_effect = RuntimeError("unavailable")
        with self.assertRaisesRegex(RuntimeError, "unavailable"):
            self.storage.store("poster", "/abc.jpg")
        self.client.put_object.assert_not_called()
        response.close.assert_called_once()

    def test_download_is_bounded_before_image_decode(self):
        self.client.head_object.side_effect = Missing()
        response = self.session.get.return_value
        response.status_code = 200
        response.iter_content.return_value = [b"x" * (20 * 1024 * 1024), b"y"]
        with self.assertRaisesRegex(ValueError, "download limit"):
            self.storage.store("poster", "/abc.jpg")
        self.client.put_object.assert_not_called()
        response.close.assert_called_once()

    def test_corrupt_image_is_never_published(self):
        self.client.head_object.side_effect = Missing()
        response = self.session.get.return_value
        response.status_code = 200
        response.iter_content.return_value = [b"not an image"]
        with self.assertRaises(Exception):
            self.storage.store("backdrop", "/abc.jpg")
        self.client.put_object.assert_not_called()

    def test_row_retains_old_artwork_on_failure_and_retries_next_run(self):
        flow = Mock()
        flow.summaryEnabled = True
        row = {"tmdb_id": 123, "en_poster": "old-poster", "backdrop": "old-backdrop"}
        data = {"poster_path": "/new.jpg", "backdrop_path": "/new-backdrop.jpg"}
        with patch.object(self.storage, "store", side_effect=RuntimeError("temporary upload failure")):
            first = self.storage.resolve_row(flow, row.copy(), data)
        self.assertEqual(first["en_poster"], "old-poster")
        self.assertEqual(first["backdrop"], "old-backdrop")

        from backend.dataflow.utils.ArtworkStorage import ArtworkResult, VARIANTS
        def completed(kind, path):
            urls = tuple((width, self.storage.image_url(kind, path, width)) for width in VARIANTS[kind])
            primary = dict(urls)[342 if kind == "poster" else 1280]
            return ArtworkResult(path, primary, urls)
        with patch.object(self.storage, "store", side_effect=completed):
            retry = self.storage.resolve_row(flow, row.copy(), data)
        self.assertTrue(retry["en_poster"].startswith("https://images.example.test/api/images/v1/poster/"))
        self.assertTrue(retry["backdrop"].startswith("https://images.example.test/api/images/v1/backdrop/"))
        self.assertNotIn("poster_path", retry)
        self.assertNotIn("backdrop_path", retry)

    def test_one_failed_image_does_not_block_a_complete_other_image(self):
        flow = Mock()
        flow.summaryEnabled = False
        row = {"tmdb_id": 123, "en_poster": "old-poster", "backdrop": "old-backdrop"}
        from backend.dataflow.utils.ArtworkStorage import ArtworkResult
        poster = ArtworkResult("/new.jpg", "new-poster", ((342, "new-poster"),))
        with patch.object(self.storage, "store", side_effect=[poster, RuntimeError("backdrop failed")]):
            result = self.storage.resolve_row(
                flow,
                row,
                {"poster_path": "/new.jpg", "backdrop_path": "/new-backdrop.jpg"},
            )
        self.assertEqual(result["en_poster"], "new-poster")
        self.assertEqual(result["backdrop"], "old-backdrop")

    def test_r2_budget_exhaustion_propagates_to_fail_the_pipeline_job(self):
        from backend.utils.log.r2_budget import R2BudgetExceeded

        with patch.object(self.storage, "store", side_effect=R2BudgetExceeded("Class A budget reached")):
            with self.assertRaises(R2BudgetExceeded):
                self.storage.resolve_row(
                    Mock(),
                    {"tmdb_id": 123},
                    {"poster_path": "/new.jpg"},
                )


if __name__ == "__main__":
    unittest.main()
