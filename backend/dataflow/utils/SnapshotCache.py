"""Reuse complete, unchanged snapshot groups across publication runs."""
from collections import Counter
import gzip
from hashlib import sha256
import json
import os
import sys
from pathlib import Path
import re
import tempfile
from uuid import UUID


def signature(groups):
    if not isinstance(groups, list):
        raise ValueError("Missing snapshot manifest")
    result = {}
    for sid, count, digest in groups:
        sid = "legacy" if sid is None else sid
        if ((sid != "legacy" and str(UUID(sid)) != sid) or sid in result or type(count) is not int
                or count <= 0 or not re.fullmatch("[0-9a-f]{64}", digest)):
            raise ValueError("Invalid or legacy snapshot")
        result[sid] = [count, digest]
    return result


def complete(rows, manifest):
    return (Counter((row["snapshot_id"] or "legacy") for row in rows) ==
            {key: value[0] for key, value in manifest.items()}
            and len({row["id"] for row in rows}) == len(rows))


class SnapshotCache:
    def __init__(self, client, table, path):
        self.path = path
        self.manifest = signature(client.rpc("publication_snapshot_digests", {"p_table": table}).execute().data)
        self.rows = []
        self.fetch = None
        try:
            data = path.read_bytes()
            if sha256(data[32:]).digest() != data[:32]:
                return
            old, rows = json.loads(gzip.decompress(data[32:]))
            if not complete(rows, old):
                return
            changed = [k for k, v in self.manifest.items() if old.get(k) != v]
            if "legacy" in changed:
                return
            self.rows = [r for r in rows if (r["snapshot_id"] or "legacy") in self.manifest
                         and r["snapshot_id"] not in changed]
            self.fetch = changed
        except (OSError, ValueError, KeyError, TypeError, EOFError):
            pass

    def finish(self, rows):
        if not complete(rows, self.manifest):
            raise RuntimeError("Inconsistent snapshot counts; publication refused")
        rows.sort(key=lambda row: row["id"])
        if self.fetch == []:
            return
        tmp = None
        try:
            self.path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
            payload = gzip.compress(json.dumps([self.manifest, rows]).encode(), compresslevel=1)
            with tempfile.NamedTemporaryFile(dir=self.path.parent, delete=False) as f:
                tmp = Path(f.name)
                f.write(sha256(payload).digest() + payload)
            os.replace(tmp, self.path)
        except OSError:
            if tmp:
                tmp.unlink(missing_ok=True)


def prepare(client, table):
    if os.getenv("KARTISERET_FULL_READ") == "1":
        return None
    try:
        target = sha256(os.environ["SUPABASE_URL"].encode()).hexdigest()
        return SnapshotCache(client, table, Path.home() / ".cache" / "kartiseret" / target / table)
    except Exception as error:
        print(f"{table}: full publication scan ({type(error).__name__})", file=sys.stderr)
        return None
