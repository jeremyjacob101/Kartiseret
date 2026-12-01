"""Resolve posters from matched Hebrew cinema records in source order."""

import logging
from urllib.parse import urlsplit

from backend.cinema_names import canonical_cinema_name
from backend.dataflow.utils.ArtworkStorage import ArtworkStorage
from backend.utils.log.cloudflare_storage import LeaseLostError
from backend.utils.log.r2_budget import R2BudgetError, R2BudgetExceeded

_SOURCE_HOSTS = {
    "planet cinema": ("planetcinema.co.il", "yesplanet.co.il", "cineworld.com"),
    "cinema city": ("cinema-city.co.il", "static.wixstatic.com", "cdn.presglobal.pro"),
    "movieland": ("movieland.co.il",),
    "hot cinema": ("hotcinema.co.il",),
    "lev cinema": ("lev.co.il",),
    "rav hen": ("rav-hen.co.il", "ravhen.co.il", "cineworld.com"),
}
_SOURCE_RANK = {source: rank for rank, source in enumerate(_SOURCE_HOSTS)}
logger = logging.getLogger(__name__)


def valid_cinema_url(source, url):
    if not isinstance(url, str) or len(url) > 4096:
        return False
    try:
        parsed = urlsplit(url)
        host = parsed.hostname or ""
        return (
            parsed.scheme == "https"
            and not parsed.username and not parsed.password
            and parsed.port in (None, 443)
            and bool(parsed.path.strip("/"))
            and any(host == domain or host.endswith("." + domain) for domain in _SOURCE_HOSTS.get(source, ()))
        )
    except ValueError:
        return False


def resolve_cinema_artwork(flow, output, rows, previous=None):
    previous = previous or {}
    stored_url = previous.get("he_poster")
    stored_source = previous.get("he_poster_source")
    if stored_url and stored_source in _SOURCE_RANK:
        output.update(he_poster=stored_url, he_poster_source=stored_source)
    candidates = set()
    for row in rows:
        source = canonical_cinema_name(row.get("cinema")).casefold()
        url = row.get("hebrew_poster_link")
        if valid_cinema_url(source, url):
            candidates.add((_SOURCE_RANK[source], source, url))
    if not candidates:
        return
    storage = ArtworkStorage.for_flow(flow)
    if storage is None:
        return
    for rank, source, url in sorted(candidates):
        if stored_url and rank > _SOURCE_RANK.get(stored_source, len(_SOURCE_RANK)):
            break
        try:
            result = storage.store_cinema_poster(source, url)
        except (LeaseLostError, R2BudgetError, R2BudgetExceeded):
            raise
        except Exception:
            logger.warning("Could not store Hebrew poster from %s", source, exc_info=True)
            continue
        output.update(he_poster=result.url, he_poster_source=source)
        return
