from backend.scraping.BaseCinema import BaseCinema

from datetime import datetime
import re


class HCsoon(BaseCinema):
    CINEMA_NAME = "Hot Cinema"
    URL = "https://hotcinema.co.il/ComingSoon"
    DEFAULT_SCRAPE_MODE = "auto"

    def requests_logic(self):
        from backend.scraping.utils.HotCinemaSoonRequests import collect_hot_soon
        return collect_hot_soon(self)

    def logic(self):
        self.driver.set_page_load_timeout(45)
        self.driver.set_script_timeout(15)
        self.waitForVisible("/html/body/div[2]/div[4]/div[2]/div/div/div[2]/div[1]/div[1]/a")
        self.jsRemoveAll("#liteboxFormat14, .pp-backdrop")
        self.tryExceptPass(lambda: self.click("/html/body/div[7]/div/button"))
        self.tryExceptPass(lambda: self.click("/html/body/div[7]/div/div/button"))
        self.clickWhenReady("/html/body/div[3]/div/div/div[1]/a")
        self.zoomOut(50, 0)

        for film_block in range(2, self.lenElements("/html/body/div[2]/div[4]/div[2]/div/div/div") + 1, 2):
            for film_card in range(1, self.lenElements(f"/html/body/div[2]/div[4]/div[2]/div/div/div[{film_block}]/div/h4")):
                self.english_hrefs.append(self.element(f"/html/body/div[2]/div[4]/div[2]/div/div/div[{film_block}]/div[{film_card}]/div[1]/a").get_attribute("href"))
        for href in self.english_hrefs:
            self.driver.get(re.sub(r"/movie/(\d+)/.*$", r"/movie/\1/x", href))
            if self.is_forbidden_page() or "ERR_TOO_MANY_REDIRECTS" in self.driver.page_source:
                continue
            self.waitForVisible("/html/body/div[2]/div[4]/div[2]/div[1]/div[1]/div[2]/div[2]/div[1]/div[1]/h1")

            self.english_title = self.element("/html/body/div[2]/div[4]/div[2]/div[1]/div[1]/div[2]/div[2]/div[1]/div[2]/h2").text.strip()
            self.hebrew_title = self.element("/html/body/div[2]/div[4]/div[2]/div[1]/div[1]/div[2]/div[2]/div[1]/div[1]/h1").text.strip()
            self.hebrew_poster_link = browser_poster(self.driver)

            if "סטנדאפ" in self.english_title or "סטנדאפ" in self.hebrew_title or "מדובב לרוסית" in self.hebrew_title or "מדובב לעברית" in self.hebrew_title or "מדובב לצרפתית" in self.hebrew_title or "מדובב לערבית" in self.hebrew_title or "סינימה אישי" in self.hebrew_title or "קומדי בר" in self.hebrew_title or "HFR" in self.hebrew_title or "תלת-ממד" in self.hebrew_title:
                continue

            self.hebrew_title = re.sub(r"^\s*סינמה נוסטלגיה\s*[-–—]\s*", "", self.hebrew_title).strip()
            self.hebrew_title = re.sub(r"^\s*סינמה נוסטלגי\s*[-–—]\s*", "", self.hebrew_title).strip()
            self.hebrew_title = re.sub(r"\s*אנגלית\s*$", "", self.hebrew_title).strip()

            raw_text = (self.element("/html/body/div[2]/div[4]/div[2]/div[1]/div[1]/div[2]/div[2]/div[2]/div[1]/div[2]").text or "").strip()
            last_token = raw_text.split()[-1] if raw_text else ""
            self.release_year = int(last_token) if last_token.isdigit() and len(last_token) == 4 else None

            self.rating = self.element("/html/body/div[2]/div[4]/div[2]/div[1]/div[1]/div[2]/div[2]/div[2]/div[1]/div[3]/div[2]/div[2]/span").text.strip()
            self.runtime = self.tryExceptNone(lambda: int(re.sub(r"\D", "", self.element("/html/body/div[2]/div[4]/div[2]/div[1]/div[1]/div[2]/div[2]/div[2]/div[1]/div[3]/div[1]/div[2]/span").text.strip())))

            release_date = self.element("/html/body/div[2]/div[4]/div[2]/div[1]/div[1]/div[2]/div[2]/div[2]/div[1]/div[3]/div[2]/div[1]/span").text.split(":")[1].strip().replace(".", "/")
            self.release_date = datetime.strptime(release_date, "%d/%m/%Y").date().isoformat()

            self.appendToGatheringInfo()
from backend.scraping.utils.HebrewPoster import browser_poster
