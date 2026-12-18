from backend.scraping.BaseCinema import BaseCinema

from datetime import datetime
import re


class LevCinema(BaseCinema):
    CINEMA_NAME = "Lev Cinema"
    URL = "https://www.lev.co.il/en/"
    DEFAULT_SCRAPE_MODE = "auto"

    def requests_logic(self):
        from backend.scraping.utils.LevRequests import collect_lev
        return collect_lev(self, coming_soon=False)

    def _film_links(self, tab):
        self.waitForElement(f"#tab-{tab}")
        links = [a.get_attribute("href") for a in self.elements(f"#tab-{tab} .feat > a:first-child")]
        if tab != 1:
            return links

        # Capture both tabs and the branch URLs before navigating away.
        self.waitForElement("#tab-2")
        seen = set(links)
        seen.update(a.get_attribute("href") for a in self.elements("#tab-2 .feat > a[href]"))
        branches = dict.fromkeys(a.get_attribute("href") for a in self.elements('a[href*="/location/"]'))
        for branch in branches:
            if not branch or not branch.startswith(self.URL + "location/"):
                continue
            self.driver.get(branch)
            for card in self.elements('.movie_list .item > a[href*="/movies/"]'):
                href = card.get_attribute("href")
                if href and href.startswith(self.URL + "movies/") and href not in seen:
                    seen.add(href)
                    links.append(href)
        return links

    def logic(self):
        self.driver.set_page_load_timeout(45)
        self.driver.set_script_timeout(15)
        cinemas_selector = "//*[@id='content']//div[contains(@class, 'movie_shows')]/div[contains(@class, 'forloc') and div/div[contains(@class, 'showitem')]]"

        for tab_view in (1, 2):
            for href in self._film_links(tab_view):
                hebrew_title_href = re.sub(r"(/)en(/)", r"\1", href)
                self.driver.get(hebrew_title_href)
                self.hebrew_title = str(self.waitForElement("#content .movie_title h1").text)
                self.hebrew_poster_link = browser_poster(self.driver)

                self.driver.get(href)

                self.english_title = str(self.waitForElement("#content .movie_title h1").text).strip() or self.hebrew_title
                self.dub_language = None
                if "dubbed" in self.english_title.lower():
                    self.english_title = re.sub(r"\b[dD]ubbed\b", "", self.english_title).strip()
                    self.hebrew_title = self.hebrew_title.replace("מדובב", "").strip()
                    self.dub_language = "Hebrew"
                if "dubbded" in self.english_title.lower():
                    self.english_title = re.sub(r"\b[dD]ubbded\b", "", self.english_title).strip()
                    self.hebrew_title = self.hebrew_title.replace("מדובב", "").strip()
                    self.dub_language = "Hebrew"
                if isinstance(self.hebrew_title, str) and self.hebrew_title.endswith(" אנגלית"):
                    self.hebrew_title = self.hebrew_title[: -len(" אנגלית")].strip()

                self.release_year = self.element("#content .allwithline > div:nth-of-type(1)").text
                self.release_year = int(m.group(0)) if (m := re.search(r"\b(19|20)\d{2}\b", self.release_year)) else None

                self.original_language = self.element("#content .allwithline > div:nth-of-type(2)").text
                self.original_language = str(m.group(1)) if (m := re.search(r"^\s*([A-Za-z]+)", self.original_language)) else "Hebrew"

                self.rating = self.element("#content .movie_age").text
                self.rating = str(self.rating.split(":", 1)[1].strip()) if self.rating else "All"

                runtime = self.element("#content .allwithline > div:nth-of-type(3)").text
                self.runtime = runtime if runtime and runtime.isdigit() else None

                for city in range(1, self.lenElements(cinemas_selector) + 1):
                    self.screening_city = str(self.element(f"{cinemas_selector}[{city}]/h3").text)

                    crossed_year = False
                    trying_year = self.current_year
                    for day in range(1, self.lenElements(f"{cinemas_selector}[{city}]/div[contains(@class, 'showlist')]") + 1):
                        self.date_of_showing = self.element(f"{cinemas_selector}[{city}]/div[contains(@class, 'showlist')][{day}]/span").text
                        self.date_of_showing = re.search(r"\d{1,2}/\d{1,2}", self.date_of_showing).group(0)
                        dd, mm = re.search(r"(\d{1,2})/(\d{1,2})", self.date_of_showing).groups()
                        if self.current_month == "12" and not crossed_year and (str(mm) == "1" or str(mm) == "01" or str(mm) == "2" or str(mm) == "02" or str(mm) == "3" or str(mm) == "03" or str(mm) == "4" or str(mm) == "04"):
                            crossed_year = True
                            trying_year = str(int(trying_year) + 1)
                        yyyy = str(trying_year)
                        self.date_of_showing = datetime.strptime(f"{yyyy}/{dd}/{mm}", "%Y/%d/%m").date().isoformat()

                        for time in range(1, self.lenElements(f"{cinemas_selector}[{city}]/div[contains(@class, 'showlist')][{day}]/div[contains(@class, 'showitem')]") + 1):
                            time_element = self.element(f"{cinemas_selector}[{city}]/div[contains(@class, 'showlist')][{day}]/div[contains(@class, 'showitem')][{time}]/a")
                            self.showtime = str(time_element.text)
                            self.english_href = str(time_element.get_attribute("href") + "?lang=en")
                            self.hebrew_href = str(time_element.get_attribute("href") + "?lang=he")
                            self.screening_type = "Regular"
                            self.screening_tech = "2D"

                            self.appendToGatheringInfo()

            self.driver.get(self.URL)
from backend.scraping.utils.HebrewPoster import browser_poster
