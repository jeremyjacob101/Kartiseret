"""Hot Cinema theater/date API collector, retaining browser output conventions."""

from calendar import monthrange
from datetime import date, datetime, timedelta
import re
from urllib.parse import urljoin

from bs4 import BeautifulSoup
import requests

from backend.scraping.utils.HebrewPoster import movie_page_id, page_poster
from backend.scraping.utils.InitializeBaseCinema import CHROME_USER_AGENT
from backend.scraping.utils.ScrapeRequests import configure_scrape_session


def _text(element):
    return ' '.join(element.get_text(' ', strip=True).split()) if element else ''


def collect_hot_cinema(scraper):
    scraper._coverage = {
        'films_completed': 0,
        'arabic_dub_cards_skipped': 0,
        'russian_dub_cards_skipped': 0,
        'cinemas_completed': 0,
        'dates_completed': 0,
        'date_filter_dates_discovered': 0,
        'dates_with_events_missing_from_filter': 0,
        'explicit_empty_dates': 0,
        'unlisted_films_skipped': 0,
    }
    ticket_sites = {'16': 1197, '14': 1194, '1': 1183, '17': 1191, '9': 1195, '2': 1184, '15': 1192, '6': 1181, '8': 1193, '5': 1182, '3': 1196, '22': 1198}
    with requests.Session() as session:
        configure_scrape_session(session, stats=getattr(scraper, '_http_stats', None))
        session.headers.update({'User-Agent': CHROME_USER_AGENT})

        def get(url, params=None):
            response = session.get(url, params=params, timeout=(10, 30))
            response.raise_for_status()
            return response

        home = BeautifulSoup(get(scraper.URL).text, 'html.parser')
        cards = home.select('.nowInTheaters-page > .container > .row > .movie-box-wrapper > div > div > a')
        if not cards or any(not card.get('href') for card in cards):
            raise ValueError('Hot Cinema film listing is missing or incomplete')
        scraper._coverage['films_expected'] = len(cards)
        metadata = {}
        metadata_by_id = {}
        russian_dub_ids = set()
        for card in cards:
            title = _text(card.parent.parent.find('h4', recursive=False))
            if scraper.ARABIC_DUB_LABEL in title:
                scraper._coverage['arabic_dub_cards_skipped'] += 1
                scraper._coverage['films_completed'] += 1
                continue
            if scraper.RUSSIAN_DUB_LABEL in title or scraper.is_russian_dub_slug(card['href']):
                if film_id := movie_page_id(card['href']):
                    russian_dub_ids.add(film_id)
                scraper._coverage['russian_dub_cards_skipped'] += 1
                scraper._coverage['films_completed'] += 1
                continue
            url = urljoin(scraper.URL, card['href'])
            page = BeautifulSoup(get(url).text, 'html.parser')
            block = page.select_one('.movie-page > .d-none.d-md-block .movie-details .left-side')
            if block is None or block.select_one('h1') is None or block.select_one('h2') is None or block.select_one('.desc2') is None:
                raise ValueError(f'Hot Cinema film details are missing: {url}')
            he, en = _text(block.select_one('h1')), _text(block.select_one('h2'))
            if not he:
                raise ValueError(f'Hot Cinema film title is empty: {url}')
            desc = _text(block.select_one('.desc2'))
            last = desc.split()[-1] if desc else ''
            year = int(last) if last.isdigit() and len(last) == 4 else None
            rows = block.select('.desc3 .row')
            runtime = rating = None
            if rows:
                values = rows[0].select('.desc-text')
                digits = re.sub(r'\D', '', _text(values[1])) if len(values) > 1 else ''
                runtime = int(digits) if digits else None
            if len(rows) > 1:
                values = rows[1].select('.desc-text')
                rating = _text(values[1]) if len(values) > 1 else None
            metadata[he] = (en, year, rating, runtime)
            if film_id := movie_page_id(url):
                metadata_by_id[film_id] = (*metadata[he], page_poster(page, url))
            scraper._coverage['films_completed'] += 1

        cinemas = {}
        for link in home.select('a[href^="/theater/"]'):
            match = re.search(r'/theater/(\d+)', link.get('href', ''))
            if match:
                cinemas.setdefault(match.group(1), _text(link))
        if not cinemas:
            raise ValueError('Hot Cinema theater list is missing')
        scraper._coverage['cinemas_expected'] = len(cinemas)
        current = scraper.today_date.date()
        next_month_year = current.year + (current.month == 12)
        next_month = current.month % 12 + 1
        window_end = date(
            next_month_year,
            next_month,
            monthrange(next_month_year, next_month)[1],
        )
        calendar_dates = [
            current + timedelta(days=offset)
            for offset in range((window_end - current).days + 1)
        ]
        scraper._coverage['calendar_dates_expected'] = len(calendar_dates) * len(cinemas)
        for cinema, city in cinemas.items():
            if cinema not in ticket_sites or not city:
                raise ValueError(f'Hot Cinema theater has no known booking site: {cinema}')
            theater = BeautifulSoup(get(urljoin(scraper.URL, f'/theater/{cinema}')).text, 'html.parser')
            heading = theater.select_one('h1')
            if heading is None or not _text(heading):
                raise ValueError(f'Hot Cinema theater page has no heading: {cinema}')
            city = _text(heading)
            query = {'movieid': '', 'date': '', 'theatreid': cinema, 'time': '', 'type': '', 'lang': ''}
            dates = get('https://hotcinema.co.il/MovieEventsDaysFilter', query).json()
            if not isinstance(dates, list):
                raise ValueError('Hot Cinema date filter returned an invalid response')
            discovered_dates = set()
            for day in dates:
                parsed = datetime.strptime(day, '%d/%m/%Y').date()
                if current <= parsed <= window_end:
                    discovered_dates.add(parsed)
            scraper._coverage['date_filter_dates_discovered'] += len(discovered_dates)

            # The site's date filter has intermittently omitted whole scheduled
            # dates while returning HTTP 200. Query each calendar date directly
            # so omissions in that discovery response cannot silently drop rows.
            for parsed in calendar_dates:
                day = parsed.strftime('%d/%m/%Y')
                params = {'movieid': '', 'date': day, 'theatreid': cinema, 'site': '', 'time': '', 'type': '', 'lang': '', 'kinorai': '', 'genreId': 0, 'screentype': '', 'subdub': '', 'isnew': 'false'}
                result = get('https://hotcinema.co.il/tickets/TheaterEvents2', params).json()
                if not isinstance(result, dict) or not isinstance(result.get('TheaterEvents'), list):
                    raise ValueError('Hot Cinema theater/date response is invalid')
                if not result['TheaterEvents']:
                    scraper._coverage['explicit_empty_dates'] += 1
                elif parsed not in discovered_dates:
                    scraper._coverage['dates_with_events_missing_from_filter'] += 1
                for movie in result['TheaterEvents']:
                    raw_name = movie.get('MovieName')
                    if not isinstance(raw_name, str):
                        raise ValueError('Hot Cinema event has no film name')
                    name = ' '.join(raw_name.split())
                    film_id = str(movie.get("MovieId") or "")
                    if (
                        scraper.ARABIC_DUB_LABEL in name
                        or scraper.RUSSIAN_DUB_LABEL in name
                        or film_id in russian_dub_ids
                    ):
                        continue
                    details = metadata_by_id.get(film_id)
                    if details is None and name not in metadata:
                        scraper._coverage['unlisted_films_skipped'] += 1
                        continue
                    details = details or (*metadata[name], None)
                    scraper.english_title, scraper.release_year, scraper.rating, scraper.runtime, scraper.hebrew_poster_link = details
                    scraper.hebrew_title = name
                    if scraper.english_title == 'Comedy Bar' or scraper.hebrew_title == 'קומדי בר' or 'comedy bar' in scraper.english_title or 'Comedy Bar' in scraper.english_title:
                        continue
                    scraper.dub_language = None
                    if 'מדובב לעברית' in scraper.hebrew_title:
                        scraper.dub_language = 'Hebrew'
                        scraper.hebrew_title = scraper.hebrew_title.split('מדובב לעברית', 1)[0].strip()
                    if 'מדובב לצרפתית' in scraper.hebrew_title:
                        scraper.dub_language = 'French'
                        scraper.hebrew_title = scraper.hebrew_title.split('מדובב לצרפתית', 1)[0].strip()
                    if scraper.hebrew_title.endswith(' אנגלית'):
                        scraper.hebrew_title = scraper.hebrew_title.removesuffix(' אנגלית').strip()
                    if 'תלת-ממד HFR' in scraper.hebrew_title:
                        tech = '3D HFR'
                        scraper.hebrew_title = scraper.hebrew_title.split('תלת-ממד HFR', 1)[0].strip()
                    elif 'HFR' in scraper.hebrew_title:
                        tech = '2D HFR'
                        scraper.hebrew_title = scraper.hebrew_title.split('HFR', 1)[0].strip()
                    elif 'תלת-ממד' in scraper.hebrew_title:
                        tech = '3D'
                        scraper.hebrew_title = scraper.hebrew_title.split('תלת-ממד', 1)[0].strip()
                    else:
                        tech = '2D'
                    if not isinstance(movie.get('Dates'), list):
                        raise ValueError('Hot Cinema film has no screening list')
                    for event in movie['Dates']:
                        if not event.get('EventId') or not event.get('Hour'):
                            raise ValueError('Hot Cinema screening has no event ID or time')
                        is_performance = event.get('IsPerformance') or event.get('IsPreformance') or movie.get('IsPerformance') or movie.get('IsPreformance') or movie.get('ScreeningType') == 'לא רק קולנוע'
                        scraper.screening_type = 'Not Just Cinema' if is_performance else 'Premium' if event.get('IsVIP') else 'Regular'
                        scraper.screening_tech = tech + (' Atmos' if event.get('IsAtmos') else '')
                        scraper.showtime = event['Hour']
                        site = ticket_sites[cinema]
                        ticket = f'https://tickets.hotcinema.co.il/site/{site}/tickets?code={site}-{event["EventId"]}'
                        scraper.english_href = ticket + '&languageid=en_gb'
                        scraper.hebrew_href = ticket + '&languageid=he_IL'
                        scraper.screening_city = city
                        scraper.date_of_showing = parsed.isoformat()
                        scraper.appendToGatheringInfo()
                scraper._coverage['dates_completed'] += 1
            scraper._coverage['cinemas_completed'] += 1
