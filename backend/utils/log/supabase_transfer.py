"""One run per worker process. Count HTTP response bodies across its threads."""
from collections import Counter
from functools import wraps
import json
import sys
from threading import Lock

_lock = Lock()
_counts = None


def record_response(response):
    with _lock:
        counts = _counts
    if counts is None:
        return
    # PostgREST already buffers these responses. HTTPX retains the decoded
    # content for the SDK and tracks compressed body bytes separately.
    body = response.read()
    resource = response.request.url.path.rsplit("/", 1)[-1]
    key = f"{response.request.method} {resource}"
    with _lock:
        entry = counts.setdefault(key, Counter())
        entry["requests"] += 1
        entry["body_bytes"] += response.num_bytes_downloaded
        entry["decoded_bytes"] += len(body)


def measure_run(function):
    @wraps(function)
    def measured(run_id, *args, **kwargs):
        global _counts
        with _lock:
            previous, _counts = _counts, {}
        try:
            return function(run_id, *args, **kwargs)
        finally:
            with _lock:
                counts, _counts = _counts, previous
                totals = Counter()
                for entry in counts.values():
                    totals.update(entry)
                summary = json.dumps(dict(run_id=run_id, totals=totals, endpoints=counts), sort_keys=True)
            print("Supabase REST transfer " + summary, file=sys.stderr)
    return measured
