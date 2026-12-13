from contextlib import redirect_stderr
import gzip
from io import StringIO
import json
from unittest import TestCase

import httpx
from backend.utils.log.supabase_transfer import measure_run, record_response


class TransferTests(TestCase):
    def test_compressed_responses_and_run_isolation(self):
        raw = b"[]" * 100
        wire = gzip.compress(raw)

        @measure_run
        def run(run_id):
            if run_id == 2:
                return
            response = httpx.Response(200, request=httpx.Request("POST", "https://example.org/rpc/tmdb_archive_details?secret=abc"),
                                      stream=httpx.ByteStream(wire), headers={"Content-Encoding": "gzip"})
            record_response(response)
            self.assertEqual(response.read(), raw)

        output = StringIO()
        with redirect_stderr(output):
            run(1)
            run(2)
        first, second = [json.loads(line.removeprefix("Supabase REST transfer ")) for line in output.getvalue().splitlines()]
        self.assertEqual(first["totals"], dict(requests=1, body_bytes=len(wire), decoded_bytes=len(raw)))
        self.assertNotIn("secret", output.getvalue())
        self.assertEqual(second["totals"], {})
