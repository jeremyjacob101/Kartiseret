import json
from unittest import TestCase
from unittest.mock import Mock, patch
from uuid import uuid4

from backend.dataflow.utils.PublicationWorkspace import PublicationWorkspace
from backend.dataflow.utils.ScreeningScope import select_groups, verify

TABLE = "allShowtimes"


class ScreeningScopeTests(TestCase):
    def setUp(self):
        self.ids = [str(uuid4()) for _ in range(5)]
        self.manifests = [
            dict(snapshot_id=sid, table_name=TABLE, cinema="Lev", run_id=i+1,
                 status="failed" if i == 3 else "complete")
            for i, sid in enumerate(self.ids[:4])
        ]
        self.groups = [[sid, 1, i == 1] for i, sid in enumerate(self.ids)] + [[None, 1, False]]

    def test_failed_attempt_legacy_orphans_and_historical_work(self):
        expected = {self.ids[1]: 1, self.ids[3]: 1, self.ids[4]: 1, None: 1}
        self.assertEqual(select_groups(TABLE, self.manifests, self.groups), expected)
        self.assertNotIn(self.ids[2], select_groups(TABLE, self.manifests, self.groups[:3]))
        with self.assertRaises(ValueError):
            select_groups(TABLE, self.manifests, self.groups * 2)
        with self.assertRaises(RuntimeError):
            verify([], expected)

    @patch.dict("os.environ", {"KARTISERET_FULL_READ": "0"})
    @patch("backend.dataflow.utils.ScreeningScope.PostgresPublicationPublisher.from_environment", return_value=None)
    def test_two_independent_runs_replan_and_preserve_diff(self, publisher):
        for _ in range(2):
            client = Mock()
            client.rpc.return_value.execute.return_value.data = self.groups
            ws = PublicationWorkspace("nowplayings", client=client, scoped_mapping=True)
            ws.tables["pipeline_scrape_snapshots"] = self.manifests
            ws.baseline["pipeline_scrape_snapshots"] = self.manifests
            ws.input_revisions["pipeline_scrape_snapshots"] = "1"
            ws._input_revision = Mock(return_value="2")
            query = client.table.return_value.select.return_value
            query.is_.return_value.order.return_value.limit.return_value.execute.return_value.data = [dict(id="z", snapshot_id=None)]
            wanted = [self.ids[i] for i in (1, 3, 4)]
            query.in_.return_value.order.return_value.limit.return_value.execute.return_value.data = [
                dict(id=str(i), snapshot_id=sid) for i, sid in enumerate(wanted)]
            result = ws._load(TABLE)
            query.in_.assert_called_once_with("snapshot_id", wanted)
            self.assertEqual(len(result), 4)
            self.assertEqual(ws._input_revision.call_count, 2)
            self.assertFalse(any(json.loads(part)["kind"] == "changes" for part in ws.parts()))

    def test_full_read_for_standalone_maintenance(self):
        client = Mock()
        ws = PublicationWorkspace("nowplayings", client=client)
        ws._input_revision = Mock(return_value="1")
        client.table.return_value.select.return_value.order.return_value.limit.return_value.execute.return_value.data = []
        self.assertEqual(ws._load(TABLE), [])
        client.rpc.assert_not_called()
