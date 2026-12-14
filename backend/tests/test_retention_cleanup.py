from contextlib import redirect_stdout
from datetime import date, datetime, timedelta, timezone
from io import StringIO
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import Mock, patch
from backend.utils.supabase import clear_old_entries as cleanup
from backend.dataflow.utils.PublicationWorkspace import publication_scope

class RetentionCleanupTests(TestCase):
    def client(self, results):
        client = Mock()
        client.rpc.return_value.execute.side_effect = [SimpleNamespace(data=r) for r in results]
        return client

    def result(self, deleted=0, more=False):
        return {"table": "allShowtimes", "eligible": deleted, "deleted": deleted, "has_more": more}

    def test_batches_and_totals_without_reading_catalog(self):
        client = self.client([self.result(200, True), self.result(3)])
        guard = Mock()
        with redirect_stdout(StringIO()) as output:
            n = cleanup._retire_table(client, 'allShowtimes', '2026-01-01', apply=True, lease_guard=guard)
        self.assertEqual(n, 203)
        self.assertEqual(guard.verify.call_count, 2)
        client.table.assert_not_called()
        self.assertIn('retention_batch_complete', output.getvalue())

    def test_invalid_or_partial_response_stops_without_retry(self):
        for bad in [None, {}, self.result(201), self.result(1, True), self.result(True)]:
            client = self.client([bad])
            with redirect_stdout(StringIO()), self.assertRaises(RuntimeError):
                cleanup._retire_table(client, 'allShowtimes', '2026-01-01', apply=True, lease_guard=None)
            self.assertEqual(client.rpc.call_count, 1)

    def test_transport_failure_reports_unknown_outcome_without_retry(self):
        client = Mock(); client.rpc.return_value.execute.side_effect = TimeoutError('timeout')
        with redirect_stdout(StringIO()) as output, self.assertRaises(TimeoutError):
            cleanup._retire_table(client, 'allShowtimes', '2026-01-01', apply=True, lease_guard=None)
        self.assertIn('"outcome": "unknown"', output.getvalue())
        self.assertEqual(client.rpc.call_count, 1)

    def test_lost_lease_prevents_rpc(self):
        guard = Mock(); guard.verify.side_effect = RuntimeError('lost')
        client = Mock()
        with self.assertRaises(RuntimeError):
            cleanup._retire_table(client, 'allShowtimes', '2026-01-01', apply=True, lease_guard=guard)
        client.rpc.assert_not_called()

    def test_cutoffs_and_category_are_preserved(self):
        client = Mock()
        client.rpc.side_effect = lambda name, args: SimpleNamespace(execute=lambda: SimpleNamespace(
            data={"table":args['p_table'],"eligible":7,"deleted":0,"has_more":False}))
        with patch.object(cleanup, 'create_client', return_value=client), redirect_stdout(StringIO()), patch.object(cleanup, 'datetime') as clock:
            clock.now.side_effect = lambda tz: datetime(2026, 7, 4, 23, 30, tzinfo=timezone.utc).astimezone(tz)
            counts = cleanup.clear_old_entries('soons', soons_days_ago=20, apply=False)
        self.assertEqual(counts, {'allSoons':7,'finalSoons':7})
        calls = client.rpc.call_args_list
        self.assertEqual(calls[0].args[1]['p_cutoff'], '2026-06-15')
        self.assertEqual(calls[1].args[1]['p_cutoff'], '2026-07-05')

    def test_standalone_showtime_retention_uses_200_row_batches_in_both_targets(self):
        batch_size = 200
        for target in ("production", "development"):
            with self.subTest(target=target):
                client = self.client([
                    self.result(batch_size, True),
                    self.result(3),
                    {"table": "finalShowtimes", "eligible": 0, "deleted": 0, "has_more": False},
                ])
                with (
                    patch.dict("os.environ", {"KARTISERET_TARGET": target}),
                    patch.object(cleanup, "create_client", return_value=client),
                    redirect_stdout(StringIO()),
                ):
                    counts = cleanup.clear_old_entries("nowplayings")

                self.assertEqual(counts, {"allShowtimes": batch_size + 3, "finalShowtimes": 0})
                self.assertEqual(
                    [(call.args[1]["p_table"], call.args[1]["p_batch_size"]) for call in client.rpc.call_args_list],
                    [("allShowtimes", batch_size), ("allShowtimes", batch_size), ("finalShowtimes", 200)],
                )

    def test_processed_raw_cleanup_uses_selected_tier_and_never_touches_catalog_tables(self):
        client = Mock()
        client.rpc.side_effect = lambda _name, args: SimpleNamespace(execute=lambda: SimpleNamespace(
            data={"table": args["p_table"], "eligible": 2, "deleted": 2, "has_more": False}))
        with redirect_stdout(StringIO()):
            counts = cleanup.clear_processed_raw_entries(
                showtimes_days_ago=2,
                soons_days_ago=14,
                theques_days_ago=5,
                apply=True,
                lease_guard=Mock(),
                client=client,
            )
        self.assertEqual(counts, {"allShowtimes": 2, "allSoons": 2, "allTheques": 2})
        calls = client.rpc.call_args_list
        self.assertEqual([call.args[1]["p_table"] for call in calls], ["allShowtimes", "allSoons", "allTheques"])
        self.assertEqual(
            [call.args[1]["p_cutoff"] for call in calls],
            [
                (date.today() - timedelta(days=2)).isoformat(),
                (date.today() - timedelta(days=14)).isoformat(),
                (date.today() - timedelta(days=5)).isoformat(),
            ],
        )

    def test_processed_raw_cleanup_rejects_invalid_retention_ages_before_rpc(self):
        client = Mock()
        with self.assertRaises(ValueError):
            cleanup.clear_processed_raw_entries(
                showtimes_days_ago=True,
                soons_days_ago=14,
                theques_days_ago=5,
                client=client,
            )
        client.rpc.assert_not_called()

    def test_existing_publication_retains_staged_cleanup(self):
        active = SimpleNamespace(category='nowplayings')
        with publication_scope(active), patch.object(cleanup, '_clear_old_entries', return_value={'allShowtimes':2}) as staged, patch.object(cleanup, '_retire_table') as native:
            self.assertEqual(cleanup.clear_old_entries('nowplayings'), {'allShowtimes':2})
        staged.assert_called_once(); native.assert_not_called()

    def test_invalid_configuration_does_not_delete(self):
        with patch.object(cleanup, 'create_client') as factory:
            with self.assertRaises(ValueError): cleanup.clear_old_entries('unknown')
            factory.assert_not_called()

    def test_confirmed_timeouts_reduce_batch_and_recheck_lease(self):
        from postgrest.exceptions import APIError
        timeout = APIError({"code":"57014","message":"canceling statement due to statement timeout"})
        client = Mock()
        guard = Mock()
        client.rpc.return_value.execute.side_effect = [
            timeout, SimpleNamespace(data=self.result(25, True)), timeout,
            SimpleNamespace(data=self.result(3))]
        with redirect_stdout(StringIO()):
            self.assertEqual(cleanup._retire_table(client, "allShowtimes", "2026-01-01",
                apply=True, lease_guard=guard, batch_size=50), 28)
        self.assertEqual([call.args[1]["p_batch_size"] for call in client.rpc.call_args_list], [50,25,25,10])
        self.assertEqual(guard.verify.call_count, 4)
        for error, attempts in [(timeout,3),(APIError({"code":"57014","message":"canceling statement due to user request"}),1)]:
            client.reset_mock()
            client.rpc.return_value.execute.side_effect = error
            with redirect_stdout(StringIO()), self.assertRaises(APIError):
                cleanup._retire_table(client,"allShowtimes","2026-01-01",apply=True,lease_guard=None)
            self.assertEqual(client.rpc.call_count, attempts)

    def test_lock_wait_resets_after_success_and_rechecks_lease(self):
        from postgrest.exceptions import APIError
        timeout = APIError({"code": "55P03", "message": "canceling statement due to lock timeout"})
        client, guard = Mock(), Mock()
        client.rpc.return_value.execute.side_effect = [
            timeout, SimpleNamespace(data=self.result(50, True)), timeout, timeout,
            SimpleNamespace(data=self.result(3))]
        with patch.object(cleanup.time, "sleep") as sleep, redirect_stdout(StringIO()):
            total = cleanup._retire_table(client, "allShowtimes", "2026-01-01",
                                          apply=True, lease_guard=guard, batch_size=50)
        self.assertEqual(total, 53)
        self.assertEqual([c.args[0] for c in sleep.call_args_list], [5, 5, 10])
        self.assertEqual(guard.verify.call_count, 5)
        self.assertEqual(client.rpc.call_args_list, [client.rpc.call_args] * 5)

    def test_only_confirmed_lock_timeout_gets_five_retries(self):
        from postgrest.exceptions import APIError
        for message, waits in [("canceling statement due to lock timeout", [5, 10, 20, 30, 60]),
                               ("could not obtain lock on row", [])]:
            client = Mock()
            client.rpc.return_value.execute.side_effect = APIError({"code": "55P03", "message": message})
            with patch.object(cleanup.time, "sleep") as sleep, redirect_stdout(StringIO()), self.assertRaises(APIError):
                cleanup._retire_table(client, "allShowtimes", "2026-01-01", apply=True, lease_guard=None)
            self.assertEqual([c.args[0] for c in sleep.call_args_list], waits)
            self.assertEqual(client.rpc.call_count, len(waits) + 1)
