"""Extract film artwork from the already matched Hebrew film record."""

import re
from urllib.parse import urljoin, urlsplit

from bs4 import BeautifulSoup


def poster_url(value, base):
    if not isinstance(value, str) or not value.strip():
        return None
    value = value.strip()
    if value.startswith("wix:image://v1/"):
        value = "https://static.wixstatic.com/media/" + value.split("/")[3]
    try:
        url = urljoin(base, value)
        parsed = urlsplit(url)
        if parsed.scheme == "https" and parsed.hostname and not parsed.username:
            # MovieLand serves the image at the apex and redirects its www host.
            if parsed.netloc == "www.movieland.co.il":
                parsed = parsed._replace(netloc="movieland.co.il")
            return parsed._replace(fragment="").geturl()
    except ValueError:
        pass
    return None


def record_poster(record, base):
    for key in ("imageWix", "posterLink", "posterSrc", "posterUrl", "posterImage", "posterImageUrl", "poster", "imageUrl", "image", "mediaLink"):
        value = record.get(key)
        if isinstance(value, dict):
            value = value.get("url") or value.get("src")
        url = poster_url(value, base)
        if url:
            return url
    return None


def page_poster(page, base):
    if isinstance(page, str):
        page = BeautifulSoup(page, "html.parser")
    for selector, attrs in (
        (".movie-page > .d-none.d-md-block .movie-details .right-side img.w-100, #change-bg .bg-img img, #content .movie_image img, img[itemprop='image'], .movie-poster img, .movie_poster img, img.movie-poster", ("data-src", "src")),
        ('meta[property="og:image:secure_url"], meta[property="og:image"]', ("content",)),
    ):
        for element in page.select(selector):
            for attr in attrs:
                url = poster_url(element.get(attr), base)
                if url and not any(word in urlsplit(url).path.casefold() for word in ("newlogo.", "/logo.", "placeholder", "default-poster")):
                    return url
    return None


def browser_poster(driver):
    source, url = driver.page_source, driver.current_url
    return page_poster(source, url) if isinstance(source, str) and isinstance(url, str) else None


def planet_browser_poster(driver):
    """The browser lists English films, so request the Hebrew record by ID."""
    details = driver.execute_async_script("""
        const done = arguments[arguments.length - 1];
        const id = window.filmDetails?.id;
        if (!id) return done(null);
        const path = "/il/data-api-service/v1/10100/films/byDistributorCode/";
        fetch(path + encodeURIComponent(id) + "?lang=he_IL", {
            signal: AbortSignal.timeout(8000),
        })
          .then(response => response.ok ? response.json() : null)
          .then(data => {
            const film = data?.body?.filmDetails;
            done(film?.id === id ? film : null);
          })
          .catch(() => done(null));
    """)
    return record_poster(details or {}, driver.current_url)


def movie_page_id(url):
    match = re.search(r"/movie/(\d+)(?:/|$)", urlsplit(url).path)
    return match[1] if match else None
