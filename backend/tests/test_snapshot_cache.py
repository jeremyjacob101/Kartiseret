from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import Mock
from uuid import uuid4

from backend.dataflow.utils.SnapshotCache import SnapshotCache


class SnapshotTests(TestCase):
    def test_complete_replay(self):
        client = Mock()
        with TemporaryDirectory() as directory:
            path = Path(directory) / "rows"

            def read(*groups):
                client.rpc.return_value.execute.return_value.data = list(groups)
                return SnapshotCache(client, "allShowtimes", path)

            a, b = str(uuid4()), str(uuid4())
            legacy, first, second = [[sid, 1, "a"*64] for sid in (None, a, b)]
            rows = [dict(id=i, snapshot_id=sid) for i, sid in enumerate((None, a, b))]
            cold = read(legacy, first, second)
            self.assertIsNone(cold.fetch)
            cold.finish(rows)
            warm = read(legacy, first, second)
            self.assertEqual(warm.fetch, [])
            self.assertEqual(warm.rows, rows)
            changed = read(legacy, [a, 1, "b"*64])
            self.assertEqual(changed.rows, rows[:1])
            self.assertEqual(changed.fetch, [a])
            with self.assertRaises(RuntimeError):
                changed.finish(changed.rows)
            self.assertEqual(read(legacy, first, second).rows, rows)
            changed.finish(changed.rows + [dict(rows[1], corrected=True)])
            self.assertEqual(read(legacy, [a, 1, "b"*64]).rows[1]["corrected"], True)
            path.write_bytes(b"truncated")
            self.assertIsNone(read(first).fetch)

    def test_revision_race_and_retry(self):
        from unittest.mock import patch
        from backend.dataflow.utils.PublicationWorkspace import PublicationWorkspace
        client = Mock()
        a, b = str(uuid4()), str(uuid4())
        rows = [dict(id=i, snapshot_id=sid) for i, sid in enumerate((None, a, b))]
        groups = [[sid, 1, "a"*64] for sid in (None, a, b)]
        client.rpc.return_value.execute.return_value.data = groups

        def load(revisions):
            workspace = PublicationWorkspace("nowplayings", client=client)
            workspace.cache_enabled = True
            workspace._input_revision = Mock(side_effect=revisions)
            workspace._load("allShowtimes")
            return workspace.baseline["allShowtimes"]

        with TemporaryDirectory() as directory, patch.object(Path, "home", return_value=Path(directory)), patch.dict("os.environ", {"SUPABASE_URL": "test", "KARTISERET_FULL_READ": "0"}):
            query = client.table.return_value.select.return_value
            query.order.return_value.limit.return_value.execute.return_value.data = rows
            self.assertEqual(load(["1", "1"]), rows)
            client.table.reset_mock()
            self.assertEqual(load(["1", "1"]), rows)
            client.table.assert_not_called()
            groups[1][2] = "b"*64
            updated = dict(rows[1], corrected=True)
            query.in_.return_value.order.return_value.limit.return_value.execute.return_value.data = [updated]
            with self.assertRaisesRegex(RuntimeError, "changed while reading"):
                load(["2", "3"])
            self.assertEqual(load(["3", "3"]), [rows[0], updated, rows[2]])
            self.assertEqual(query.in_.call_count, 2)
            query.in_.assert_called_with("snapshot_id", [a])
