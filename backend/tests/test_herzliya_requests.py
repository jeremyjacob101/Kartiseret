from unittest import TestCase
from unittest.mock import Mock, patch

import requests

from backend.scraping.cinematheques.HERZtheque import HERZtheque
from backend.scraping.utils.InitializeBaseCinema import InitializeBaseCinema


CARD = '''<div data-post-id="1"><a class="jet-listing-dynamic-link__link" href="/movie/1">Movie</a>
<div class="jet-listing-dynamic-field__content">01/11/2026 18:30</div></div>'''
DETAIL = '''<div data-elementor-type="single-post"><div><div><div><div></div><div><h3>Film</h3></div></div></div></div>
<h1 class="elementor-heading-title">סרט (שלישי זהב)</h1><p>2026 95 דק׳</p>
<a href="https://hcinema.smarticket.co.il/show/1">Ticket</a></div>'''


class HerzliyaRequestsTests(TestCase):
    def setUp(self):
        self.scraper = HERZtheque.__new__(HERZtheque)
        InitializeBaseCinema.__init__(self.scraper)
        self.scraper.run_id = 1

    def test_repeated_screenings_reuse_film_page_but_preserve_rows(self):
        session = Mock()
        session.get.side_effect = [Mock(text='<div id="movie-screenings">' + CARD + CARD + '</div>'), Mock(text=DETAIL)]
        with patch('backend.scraping.utils.HerzliyaRequests.requests.Session') as factory:
            factory.return_value.__enter__.return_value = session
            self.scraper.requests_logic()
        self.assertEqual(session.get.call_count, 2)
        self.assertEqual(self.scraper.gathering_info['hebrew_title'], ['סרט', 'סרט'])
        self.assertEqual(self.scraper.gathering_info['english_title'], ['Film', 'Film'])
        self.assertEqual(self.scraper.gathering_info['runtime'], [95, 95])
        self.assertEqual(self.scraper.gathering_info['date_of_showing'], ['2026-11-01'] * 2)

    def collect(self, cards, *responses):
        session = Mock()
        session.get.side_effect = [Mock(text=f'<div id="movie-screenings">{cards}</div>'), *responses]
        with patch('backend.scraping.utils.HerzliyaRequests.requests.Session') as factory:
            factory.return_value.__enter__.return_value = session
            self.scraper.requests_logic()
        return session

    def test_stale_link_is_cached_and_later_screenings_survive(self):
        missing = requests.HTTPError(response=Mock(status_code=404, text='<body class="rtl error404"></body>'))
        valid = CARD.replace('/movie/1', '/movie/2').replace('18:30', '20:00')
        session = self.collect(CARD + CARD + valid, missing, Mock(text=DETAIL))
        self.assertEqual(session.get.call_count, 3)
        self.assertEqual(self.scraper.gathering_info['showtime'], ['20:00'])
        self.assertEqual(self.scraper._coverage, {
            'cards_expected': 3, 'cards_completed': 3, 'cards_skipped_404': 2, 'distinct_pages': 2,
        })

    def test_all_stale_links_fail(self):
        missing = requests.HTTPError(response=Mock(status_code=404, text='<body class="error404"></body>'))
        with self.assertRaisesRegex(ValueError, 'All Herzliya'):
            self.collect(CARD, missing)

    def test_unconfirmed_404_and_server_errors_propagate(self):
        for status, html in [(404, 'Not found'), (503, '<body class="error404"></body>')]:
            with self.subTest(status=status), self.assertRaises(requests.HTTPError):
                self.collect(CARD, requests.HTTPError(response=Mock(status_code=status, text=html)))

    def test_browser_skips_wordpress_404_before_waiting_for_a_title(self):
        scraper = self.scraper
        scraper.driver = Mock()
        scraper._coverage = {}
        scraper.hebrew_hrefs = ['missing', 'valid']
        scraper.date_of_showings = ['01/11/2026'] * 2
        scraper.showtimes = ['18:30', '20:00']
        scraper.waitForElement = Mock()
        scraper.elements = Mock(side_effect=[[], [Mock()], [], [Mock(text='Film')]])
        scraper.element = Mock(return_value=Mock(text='סרט'))
        scraper.logic()
        self.assertEqual(scraper.waitForElement.call_count, 2)
        self.assertEqual(scraper.gathering_info['showtime'], ['20:00'])
        self.assertEqual(scraper._coverage['cards_skipped_404'], 1)

    def test_missing_card_link_fails_closed(self):
        session = Mock()
        session.get.return_value = Mock(text='<div id="movie-screenings"><div data-post-id="1"></div></div>')
        with patch('backend.scraping.utils.HerzliyaRequests.requests.Session') as factory:
            factory.return_value.__enter__.return_value = session
            with self.assertRaises(ValueError):
                self.scraper.requests_logic()
