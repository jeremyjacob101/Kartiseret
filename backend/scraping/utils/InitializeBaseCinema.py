from backend.utils.log.job_lease import create_client
from selenium import webdriver
from datetime import datetime
import time, pytz, os
import logging
from backend.utils.log.cloudflare_storage import CloudflareStorageError
from backend.utils.log.r2_budget import R2BudgetError, R2BudgetExceeded
from backend.utils.util_avg_time_history import append_recent_duration, current_weekday

runningGithubActions = os.environ.get("GITHUB_ACTIONS") == "true"
CHROME_USER_AGENT = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.6723.92 Safari/537.36"


def setUpSupabase(self):
    url = os.environ.get("SUPABASE_URL")
    key = os.environ.get("SUPABASE_SERVICE_ROLE_KEY")
    self.supabase = create_client(url, key)


def navigate(self):
    self.driver.get(self.URL)
    if self.is_forbidden_page():
        return


def build_chrome(headless: bool = True):
    options = webdriver.ChromeOptions()
    if headless:
        options.add_argument("--headless=new")
    options.add_argument("--disable-gpu")
    options.add_argument("--no-sandbox")
    options.add_argument("--disable-dev-shm-usage")
    options.add_argument(f"--window-size=1920,1080")
    options.add_argument(f"user-agent={CHROME_USER_AGENT}")
    # options.add_argument(f"user-agent=Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/99.0.4844.0 Safari/537.36")
    return webdriver.Chrome(options=options)


def logSuccessfulRun(self) -> None:
    if not runningGithubActions:
        runner_machine = os.environ.get("RUNNER_MACHINE")
        if not runner_machine:
            return

        duration_seconds = time.perf_counter() - self.startTime
        try:
            append_recent_duration(
                self.supabase,
                self.__class__.__name__,
                runner_machine,
                getattr(self, "_timing_weekday", current_weekday()),
                duration_seconds,
                transport=getattr(self, '_timing_transport', None) or 'legacy',
            )
        except (CloudflareStorageError, R2BudgetError, R2BudgetExceeded):
            raise
        except Exception:
            # Timing is advisory; a missing migration or timing outage must
            # not turn an already-published scrape into another outer retry.
            logging.getLogger(__name__).warning('Could not record scraper timing history for %s', self.__class__.__name__, exc_info=True)


class InitializeBaseCinema:
    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.sleep = lambda s=None: time.sleep(999999999 if s is None else s)

        self._timing_weekday = current_weekday()
        self.startTime = time.perf_counter()
        local_now = datetime.now(pytz.timezone("Asia/Jerusalem"))
        # Keep the existing naive-datetime interface while freezing all three
        # calendar values at the same Jerusalem-local instant.
        self.today_date = local_now.replace(tzinfo=None)
        self.current_year = str(local_now.year)
        self.current_month = str(local_now.month)

        self.showtimes = []
        self.english_titles = []
        self.hebrew_titles = []
        self.english_hrefs = []
        self.hebrew_hrefs = []
        self.hebrew_poster_links = []
        self.screening_types = []
        self.screening_techs = []
        self.original_languages = []
        self.dub_languages = []
        self.date_of_showings = []
        self.release_years = []
        self.release_dates = []
        self.directed_bys = []
        self.runtimes = []
        self.ratings = []
        self.screening_citys = []

        self.showtime = None
        self.english_title = None
        self.hebrew_title = None
        self.english_href = None
        self.hebrew_href = None
        self.hebrew_poster_link = None
        self.screening_type = None
        self.screening_tech = None
        self.original_language = None
        self.dub_language = None
        self.date_of_showing = None
        self.release_year = None
        self.release_date = None
        self.directed_by = None
        self.runtime = None
        self.rating = None
        self.screening_city = None

        self.gathering_info = {
            "showtime": [],
            "english_title": [],
            "hebrew_title": [],
            "english_href": [],
            "hebrew_href": [],
            "hebrew_poster_link": [],
            "screening_type": [],
            "screening_tech": [],
            "original_language": [],
            "dub_language": [],
            "date_of_showing": [],
            "release_year": [],
            "release_date": [],
            "directed_by": [],
            "runtime": [],
            "rating": [],
            "screening_city": [],
            "cinema": [],
            "run_id": [],
        }
