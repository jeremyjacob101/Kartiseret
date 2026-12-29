from datetime import datetime
from unittest import TestCase
from unittest.mock import Mock, patch

from backend.scraping.nowplayings.RavHen import RavHen
from backend.scraping.utils.InitializeBaseCinema import InitializeBaseCinema


class RavHenRequestsTests(TestCase):
    def test_verified_requests_collector_is_preferred_with_browser_fallback(self):
        self.assertEqual(RavHen.DEFAULT_SCRAPE_MODE, 'auto')

    def setUp(self):
        self.scraper = RavHen.__new__(RavHen)
        InitializeBaseCinema.__init__(self.scraper)
        self.scraper.today_date = datetime(2026, 12, 31, 12)
        self.scraper.current_year = '2026'
        self.scraper.current_month = '12'
        self.scraper.run_id = 1
        self.event = {
            'id': '123', 'filmId': 'film', 'cinemaId': '1058',
            'businessDay': '2027-01-01', 'eventDateTime': '2027-01-01T18:30:00',
            'bookingLink': 'https://tickets.example/api/order/123?lang=en',
            'attributeIds': ['2d', 'subbed'], 'languages': {'dubbed': []},
        }
        self.events = [self.event, self.event.copy()]
        self.films = {'film': {
            'id': 'film', 'name': 'סרט', 'releaseYear': '2026', 'length': 90,
            'languages': {'original': ['en']}, 'ageRestrictionName': '12-plus',
        }}

    def response(self, url, **kwargs):
        response = Mock()
        if url.startswith('https://www.rav-hen.co.il/#/'):
            response.text = 'apiSitesList = [{"externalCode":"1058","name":"רב חן גבעתיים"}], '
            return response
        if '/feed/' in url:
            response.json.return_value = {'body': {'posters': [{'code': film_id} for film_id in self.films]}}
        elif '/dates/in-cinema/' in url:
            response.json.return_value = {'body': {'dates': ['2027-01-01']}}
        elif '/film-events/' in url:
            response.json.return_value = {'body': {'events': self.events}}
        elif '/films/byDistributorCode/' in url:
            response.json.return_value = {'body': {'filmDetails': self.films[url.rsplit('/', 1)[-1]]}}
        else:
            raise AssertionError(url)
        return response

    def run_collector(self):
        session = Mock()
        session.get.side_effect = self.response
        with patch('backend.scraping.utils.RavHenRequests.requests.Session') as factory:
            factory.return_value.__enter__.return_value = session
            self.scraper.requests_logic()
        return session

    def test_discovers_cinema_and_catalog_preserving_duplicate_events(self):
        self.run_collector()
        data = self.scraper.gathering_info
        self.assertEqual(data['hebrew_title'], ['סרט', 'סרט'])
        self.assertEqual(data['date_of_showing'], ['2027-01-01', '2027-01-01'])
        self.assertEqual(data['screening_city'], ['Givatayim', 'Givatayim'])
        self.assertEqual(data['original_language'], ['English', 'English'])
        self.assertEqual(data['rating'], ['12+', '12+'])
        self.assertEqual(data['english_href'], ['https://tickets.example/order/123?lang=en'] * 2)

    def test_unknown_screening_format_fails_instead_of_dropping_information(self):
        self.event['attributeIds'].append('vip')
        with self.assertRaisesRegex(ValueError, 'premium format'):
            self.run_collector()

    def test_russian_screenings_do_not_affect_non_russian_films_with_the_same_title(self):
        self.films['other'] = dict(self.films['film'], id='other', length=105)
        self.events.append(dict(self.event, id='456', filmId='other', languages={'subtitles': ['he']}))
        for language in ('dubbed', 'voiceover', 'subtitles'):
            self.events.append(dict(self.event, filmId='unlisted-russian-variant', languages={language: ['ru']}))

        self.run_collector()

        self.assertEqual(self.scraper.gathering_info['hebrew_title'], ['סרט'] * 3)
        self.assertEqual(self.scraper.gathering_info['runtime'], [90, 90, 105])
        self.assertEqual(self.scraper._coverage['russian_screenings_skipped'], 3)

    def test_all_russian_screenings_are_confirmed_as_filtered_empty(self):
        self.events = [dict(self.event, languages={'dubbed': ['ru']})]

        self.run_collector()

        self.assertEqual(self.scraper.gathering_info['showtime'], [])
        self.assertEqual(self.scraper._coverage['russian_screenings_skipped'], 1)
        self.assertIn('Russian-language', self.scraper._empty_snapshot_evidence)

    def test_french_original_language_matches_existing_browser_normalization(self):
        respond = self.response
        def french(url, **kwargs):
            response = respond(url, **kwargs)
            if '/films/byDistributorCode/' in url:
                response.json.return_value['body']['filmDetails']['languages']['original'] = ['fr']
            return response
        self.response = french
        self.run_collector()
        self.assertEqual(self.scraper.gathering_info['original_language'], ['French', 'French'])

    def test_norwegian_and_multilingual_films_keep_original_language_order(self):
        self.films['film']['languages']['original'] = ['no']
        self.films['other'] = dict(self.films['film'], id='other', languages={'original': ['am', 'he']})
        self.events[1]['filmId'] = 'other'
        self.run_collector()
        self.assertEqual(self.scraper.gathering_info['original_language'], ['Norwegian', 'Amharic, Hebrew'])

    def test_unknown_original_language_still_fails_closed(self):
        respond = self.response
        def unknown(url, **kwargs):
            response = respond(url, **kwargs)
            if '/films/byDistributorCode/' in url:
                response.json.return_value['body']['filmDetails']['languages']['original'] = ['unknown']
            return response
        self.response = unknown
        with self.assertRaisesRegex(ValueError, "film film .*original language: 'unknown'"):
            self.run_collector()

    def test_metadata_for_a_different_film_id_fails_closed(self):
        respond = self.response
        def wrong_film(url, **kwargs):
            response = respond(url, **kwargs)
            if '/films/byDistributorCode/' in url:
                response.json.return_value['body']['filmDetails']['id'] = 'another-film'
            return response
        self.response = wrong_film
        with self.assertRaisesRegex(ValueError, 'film details'):
            self.run_collector()

    def test_unlisted_film_fails_instead_of_publishing_partial_data(self):
        self.event['filmId'] = 'not-in-catalog'
        with self.assertRaisesRegex(ValueError, 'absent from the catalog'):
            self.run_collector()


class RavHenBrowserTests(TestCase):
    def setUp(self):
        self.scraper = RavHen.__new__(RavHen)
        InitializeBaseCinema.__init__(self.scraper)
        self.scraper.run_id = 1
        self.scraper.screening_city = 'לוח הקרנות ב רב חן גבעתיים'
        self.scraper.date_of_showing = '2026-12-16'
        self.scraper.clearQuickbookMovieFilter = Mock()
        self.scraper.driver = Mock()
        self.scraper.hebrew_titles = ['סרט', 'סרט']
        self.scraper.english_titles = ['סרט', 'סרט']
        self.scraper.original_languages = ['English', 'English']
        self.scraper.release_years = [2026, 2026]
        self.scraper.ratings = [None, None]
        self.scraper.runtimes = [90, 105]
        self.scraper.hebrew_poster_links = [None, None]
        self.screening = {
            'title': 'סרט', 'filmLink': 'https://www.rav-hen.co.il/films/film/first#/buy-tickets?for-movie=first',
            'language': 'אנגלית (כתוביות: עברית)', 'tech': '2D', 'time': '14:00',
            'href': 'https://tickets.example/api/order/123?lang=en',
        }

    def test_uses_link_ids_and_skips_russian_before_metadata_lookup(self):
        other = dict(self.screening, filmLink='/films/other/second/?lang=he', time='15:00')
        russian = dict(self.screening, filmLink='/films/russian/unknown', language='מדובב: רוסית', time='16:00')
        self.scraper.driver.execute_script.return_value = [self.screening, other, russian]

        self.scraper.scrapeQuickbookShowtimes({'first': 0, 'second': 1})

        self.scraper.clearQuickbookMovieFilter.assert_called_once()
        self.assertEqual(self.scraper.gathering_info['showtime'], ['14:00', '15:00'])
        self.assertEqual(self.scraper.gathering_info['runtime'], [90, 105])

    def test_unknown_bookable_film_fails_instead_of_using_same_title_metadata(self):
        self.scraper.driver.execute_script.return_value = [self.screening]

        with self.assertRaisesRegex(ValueError, 'no catalog film ID'):
            self.scraper.scrapeQuickbookShowtimes({'second': 1})
