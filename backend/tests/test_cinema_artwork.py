from types import SimpleNamespace
from unittest import TestCase

from backend.dataflow.utils.CinemaArtwork import resolve_cinema_artwork, valid_cinema_url
from backend.scraping.utils.HebrewPoster import page_poster, record_poster


class CinemaArtworkTests(TestCase):
    def test_extracts_localized_api_and_page_assets(self):
        planet = "https://www.planetcinema.co.il/poster.jpg"
        self.assertEqual(record_poster({"posterLink": planet}, planet), planet)
        self.assertEqual(
            record_poster({"image": "wix:image://v1/abcd.jpg/film.jpg#originWidth=500"}, planet),
            "https://static.wixstatic.com/media/abcd.jpg",
        )
        self.assertEqual(
            page_poster('<meta property="og:image" content="/film.jpg">', planet),
            "https://www.planetcinema.co.il/film.jpg",
        )
        self.assertIsNone(page_poster('<img src="/logo.jpg">', planet))

    def test_rank_failure_and_last_good_poster(self):
        planet = {"cinema": "Yes Planet", "hebrew_poster_link": "https://www.planetcinema.co.il/film.jpg"}
        lev = {"cinema": "Lev Cinema", "hebrew_poster_link": "https://www.lev.co.il/film.jpg"}
        attempts = []

        def store(source, url):
            attempts.append(source)
            if source == "planet cinema":
                raise ValueError("Invalid image")
            return SimpleNamespace(url="https://images.example/poster.webp")

        flow = SimpleNamespace(_artwork_storage=SimpleNamespace(store_cinema_poster=store))
        output = {"en_poster": "english.jpg"}
        with self.assertLogs("backend.dataflow.utils.CinemaArtwork", level="WARNING"):
            resolve_cinema_artwork(flow, output, [lev, planet, planet])
        self.assertEqual(attempts, ["planet cinema", "lev cinema"])
        self.assertEqual(output["he_poster_source"], "lev cinema")
        self.assertEqual(output["en_poster"], "english.jpg")

        previous = {"he_poster": "previous.webp", "he_poster_source": "planet cinema"}
        attempts.clear()
        output = {}
        resolve_cinema_artwork(flow, output, [lev], previous)
        self.assertEqual(output, previous)
        self.assertEqual(attempts, [])

    def test_keeps_english_fallback_and_skips_untrusted_urls(self):
        for url in (
            "https://www.lev.co.il.evil.example/poster.jpg",
            "https://user@www.lev.co.il/poster.jpg",
            "https://www.lev.co.il:1234/poster.jpg",
            "http://www.lev.co.il/poster.jpg",
        ):
            self.assertFalse(valid_cinema_url("lev cinema", url))
        output = {"en_poster": "english.jpg"}
        resolve_cinema_artwork(SimpleNamespace(_artwork_storage=False), output, [])
        self.assertEqual(output, {"en_poster": "english.jpg"})
