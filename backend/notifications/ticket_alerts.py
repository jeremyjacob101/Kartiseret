from __future__ import annotations

from backend.utils.console.stage_progress import progress_items

from dataclasses import dataclass, field, replace
from datetime import date, datetime, timedelta
from html import escape
from typing import Any, Callable
from urllib.parse import urlsplit, urlunsplit
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo
import os
import re

import requests
from backend.utils.log.job_lease import create_client


TICKET_ALERTS_TABLE = "ticket_alert_subscriptions"
SHOWTIMES_TABLE = "finalShowtimes"
MOVIE_CODES_TABLE = "movieCodes"
RESEND_ENDPOINT = "https://api.resend.com/emails"
DEFAULT_FROM_EMAIL = "Kartiseret <notifications@seret.site>"
DEFAULT_SITE_URL = "https://seret.site"
JERUSALEM_TIME_ZONE = ZoneInfo("Asia/Jerusalem")
SHOWTIME_DAY_CUTOFF_MINUTES = 65
SHOWTIME_GRACE_PERIOD_MINUTES = 15
SHOWTIME_FILTER_BIT_COUNT = 21
SHOWTIME_FILTER_MASK_WIDTH = 4
DATE_CODE_ALPHABET = (
    "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"
)
URL_ALPHABET = "1iljIt23457fkrsvxyzFJLT0689abcdeghnopquABCDEGHKNOPQRSUVXYZmwMW"
PUBLIC_ROUTE_PATH_PATTERN = re.compile(r"^/[a-z0-9]{8}$")
ALL_FILTERS_SHORTCUT = "j"
FILTER_BIT_ASSIGNMENTS = (
    (0, "showType", "Not Just Cinema"),
    (1, "showType", "Premium"),
    (2, "showType", "Lounge"),
    (3, "showType", "Prime"),
    (4, "showType", "Upgrade"),
    (5, "showType", "VIP Light"),
    (6, "showType", "VIP"),
    (7, "screeningTech", "4DX"),
    (8, "screeningTech", "ScreenX"),
    (9, "screeningTech", "ONYX"),
    (10, "screeningTech", "Atmos"),
    (11, "screeningTech", "HFR"),
    (12, "screenFormat", "3D"),
    (13, "dubLanguage", "French"),
    (14, "dubLanguage", "Hebrew"),
    (15, "screeningTech", "IMAX"),
    (16, "dubLanguage", "Original"),
    (17, "screenFormat", "2D"),
    (18, "screeningTech", "Standard"),
    (19, "showType", "Regular"),
    (20, "screeningTech", "Infinity Vision"),
)
MOVIE_CODE_PATTERN = re.compile(r"^[0-9A-Za-z]{3}$")
EMAIL_PATTERN = re.compile(r"^[^\s@<>()\"'\\]+@[^\s@<>()\"'\\]+\.[^\s@<>()\"'\\]+$")
CITY_CODE_BY_NAME = {
    "Jerusalem": "i",
    "Tel Aviv": "l",
    "Glilot": "j",
    "Modiin": "I",
    "Herziliya": "t",
    "Afula": "2",
    "Ashdod": "3",
    "Ashkelon": "4",
    "Ayalon": "5",
    "Bat Yam": "c",
    "Beer Sheva": "7",
    "Carmiel": "f",
    "Chadera": "k",
    "Even Yehuda": "r",
    "Givatayim": "s",
    "Haifa": "v",
    "Kfar Saba": "x",
    "Kiryat Bialik": "y",
    "Kiryat Ono": "z",
    "Nahariya": "F",
    "Netanya": "J",
    "Omer": "L",
    "Petach Tikvah": "T",
    "Raanana": "0",
    "Ramat Hasharon": "6",
    "Rehovot": "8",
    "Rishon Letzion": "9",
    "Zichron Yaakov": "a",
    "Holon": "b",
}
ALERT_FILTER_OPTIONS = {
    "showType": ("Regular", "VIP", "VIP Light", "Upgrade", "Prime", "Lounge", "Premium", "Not Just Cinema"),
    "screenFormat": ("2D", "3D"),
    "screeningTech": ("Standard", "HFR", "IMAX", "Atmos", "ONYX", "ScreenX", "4DX", "Infinity Vision"),
    "dubLanguage": ("Original", "Hebrew", "French"),
}


def _text(value: Any) -> str:
    return re.sub(r"\s+", " ", str(value or "")).strip()


def _positive_int(value: Any) -> int | None:
    try:
        parsed = int(value)
    except (TypeError, ValueError):
        return None
    return parsed if parsed > 0 else None


def _parse_date(value: Any) -> date | None:
    try:
        return date.fromisoformat(_text(value))
    except (TypeError, ValueError):
        return None


def _parse_showtime_minutes(value: Any) -> int | None:
    match = re.match(r"^(\d{1,2}):(\d{2})", _text(value))
    if not match:
        return None

    hour, minute = int(match.group(1)), int(match.group(2))
    if hour > 23 or minute > 59:
        return None
    return hour * 60 + minute


def _format_showtime(value: Any) -> str | None:
    minutes = _parse_showtime_minutes(value)
    if minutes is None:
        return None
    return f"{minutes // 60:02d}:{minutes % 60:02d}"


def _jerusalem_now(value: datetime | None = None) -> datetime:
    if value is None:
        return datetime.now(JERUSALEM_TIME_ZONE)
    if value.tzinfo is None:
        return value.replace(tzinfo=JERUSALEM_TIME_ZONE)
    return value.astimezone(JERUSALEM_TIME_ZONE)


def get_cinema_date(value: datetime | None = None) -> date:
    now = _jerusalem_now(value)
    now_minutes = now.hour * 60 + now.minute
    return now.date() if now_minutes >= SHOWTIME_DAY_CUTOFF_MINUTES else now.date() - timedelta(days=1)


def is_future_showtime(
    showing_date: Any,
    showtime: Any,
    now: datetime | None = None,
) -> bool:
    cinema_date = _parse_date(showing_date)
    showtime_minutes = _parse_showtime_minutes(showtime)
    if cinema_date is None or showtime_minutes is None:
        return False

    effective_date = (
        cinema_date + timedelta(days=1)
        if showtime_minutes < SHOWTIME_DAY_CUTOFF_MINUTES
        else cinema_date
    )
    current = _jerusalem_now(now)
    if effective_date > current.date():
        return True
    if effective_date < current.date():
        return False
    return (
        showtime_minutes + SHOWTIME_GRACE_PERIOD_MINUTES
        >= current.hour * 60 + current.minute
    )


def valid_ticket_href(row: dict[str, Any]) -> str | None:
    for raw_value in (row.get("english_href"), row.get("hebrew_href")):
        href = _text(raw_value)
        if not href:
            continue
        try:
            parsed = urlsplit(href)
            if parsed.scheme.lower() in {"http", "https"} and parsed.hostname:
                return href
        except ValueError:
            continue
    return None


def safe_site_url(value: Any) -> str:
    candidate = _text(value) or DEFAULT_SITE_URL
    try:
        parsed = urlsplit(candidate)
        if (
            parsed.scheme.lower() in {"http", "https"}
            and parsed.hostname
            and not parsed.username
            and not parsed.password
        ):
            return urlunsplit(
                (parsed.scheme.lower(), parsed.netloc, parsed.path.rstrip("/"), "", "")
            )
    except ValueError:
        pass
    return DEFAULT_SITE_URL


def _show_type_tokens(value: Any) -> list[str]:
    normalized = _text(value) or "Regular"
    if normalized.casefold() == "premium":
        return ["Premium"]
    if normalized.casefold() == "not just cinema":
        return ["Not Just Cinema"]
    words = {word for word in re.split(r"[+\s/,-]+", normalized.upper()) if word}
    tokens: set[str] = set()
    for word, token in (("REGULAR", "Regular"), ("UPGRADE", "Upgrade"), ("PRIME", "Prime"), ("LOUNGE", "Lounge"), ("VIP", "VIP")):
        if word in words:
            tokens.add(token)
    if "LIGHT" in words:
        tokens.update(("VIP Light", "VIP"))
    if "BUSINESS" in words:
        tokens.add("VIP")
    return list(tokens)


def _screening_tech_parts(value: Any) -> tuple[str, list[str]]:
    normalized = _text(value) or "2D"
    has_infinity_vision = re.search(r"\bINFINITY\s+VISION\b", normalized, re.IGNORECASE) is not None
    token_map = {
        "IMAX": "IMAX", "HFR": "HFR", "SCREENX": "ScreenX", "4DX": "4DX",
        "ONYX": "ONYX", "ATMOS": "Atmos", "2D": "2D", "3D": "3D",
    }
    tokens = [
        token_map[part.upper()]
        for part in re.split(r"[+\s/,-]+", normalized)
        if part.upper() in token_map
    ]
    screen_format = "3D" if "3D" in tokens else "2D"
    tech = list(dict.fromkeys(token for token in tokens if token not in {"2D", "3D", "Standard"}))
    if has_infinity_vision:
        tech.append("Infinity Vision")
    return screen_format, tech or ["Standard"]


def _dub_language(value: Any) -> str:
    raw = _text(value)
    normalized = raw.casefold()
    if not raw:
        return "Original"
    if normalized == "hebrew":
        return "Hebrew"
    if normalized == "french":
        return "French"
    if normalized == "original":
        return "Original"
    return raw


def resolve_ticket_alert_criteria(
    defaults: dict[str, Any] | None,
    overrides: dict[str, Any] | None,
    preferred_city: str = "Jerusalem",
) -> dict[str, Any]:
    account = defaults if isinstance(defaults, dict) else {}
    title = overrides if isinstance(overrides, dict) else {}
    account_filters = account.get("filters") or {}
    title_filters = title.get("filters") or {}
    filters = {
        group: list(title_filters.get(group, account_filters.get(group, [])) or [])
        for group in ALERT_FILTER_OPTIONS
    }
    cities = title["cities"] if "cities" in title else account.get("cities")
    return {
        "cities": [preferred_city or "Jerusalem"] if cities is None else cities,
        "notificationMode": title.get("notificationMode", account.get("notificationMode", "first_any_city")),
        "filters": filters,
    }


def matches_ticket_alert_criteria(row: dict[str, Any], criteria: dict[str, Any]) -> bool:
    cities = criteria.get("cities")
    if cities is None:
        cities = ["Jerusalem"]
    city = _text(row.get("screening_city"))
    if cities is not None and city not in cities:
        return False
    exclusions = criteria.get("filters") or {}
    show_types = _show_type_tokens(row.get("screening_type"))
    screen_format, screening_tech = _screening_tech_parts(row.get("screening_tech"))
    dub_language = _dub_language(row.get("dub_language"))
    return (
        (not exclusions.get("showType") or any(value not in exclusions["showType"] for value in show_types))
        and (not exclusions.get("screenFormat") or screen_format not in exclusions["screenFormat"])
        and (not exclusions.get("screeningTech") or any(value not in exclusions["screeningTech"] for value in screening_tech))
        and (not exclusions.get("dubLanguage") or dub_language not in exclusions["dubLanguage"])
    )


@dataclass(frozen=True)
class LinkedShowtime:
    city: str
    cinema: str
    date: str
    time: str
    ticket_href: str
    title: str

    @property
    def sort_key(self) -> tuple[Any, ...]:
        minutes = _parse_showtime_minutes(self.time)
        adjusted_minutes = (
            minutes + 24 * 60
            if minutes is not None and minutes < SHOWTIME_DAY_CUTOFF_MINUTES
            else minutes
        )
        return (
            self.date,
            adjusted_minutes if adjusted_minutes is not None else 10**9,
            self.city.casefold(),
            self.cinema.casefold(),
            self.ticket_href,
        )


def select_linked_showtime(
    rows: list[dict[str, Any]],
    now: datetime | None = None,
    criteria: dict[str, Any] | None = None,
) -> LinkedShowtime | None:
    earliest_anywhere: LinkedShowtime | None = None

    for row in rows:
        city = _text(row.get("screening_city"))
        showing_date = _text(row.get("date_of_showing"))
        showtime = _format_showtime(row.get("showtime"))
        ticket_href = valid_ticket_href(row)
        if not (
            city
            and showing_date
            and showtime
            and ticket_href
            and is_future_showtime(showing_date, showtime, now)
            and matches_ticket_alert_criteria(row, criteria or {})
        ):
            continue

        candidate = LinkedShowtime(
            city=city,
            cinema=_text(row.get("cinema")),
            date=showing_date,
            time=showtime,
            ticket_href=ticket_href,
            title=_text(row.get("english_title")),
        )
        if earliest_anywhere is None or candidate.sort_key < earliest_anywhere.sort_key:
            earliest_anywhere = candidate
    return earliest_anywhere


def encode_date_code(value: date) -> str:
    epoch_day = (value - date(1970, 1, 1)).days
    return DATE_CODE_ALPHABET[epoch_day % len(DATE_CODE_ALPHABET)]


def filter_mask_from_exclusions(exclusions: Any) -> int:
    values = exclusions if isinstance(exclusions, dict) else {}
    unchecked = {
        group: { _text(value) for value in values.get(group, []) if _text(value) }
        if isinstance(values.get(group, []), (list, tuple, set))
        else set()
        for group in ALERT_FILTER_OPTIONS
    }
    return sum(
        2**bit for bit, group, value in FILTER_BIT_ASSIGNMENTS
        if value in unchecked[group]
    )


def _encode_filter_mask(mask: int) -> str | None:
    if (
        not isinstance(mask, int)
        or isinstance(mask, bool)
        or not 0 <= mask < 2**SHOWTIME_FILTER_BIT_COUNT
    ):
        return None
    remaining = mask
    digits = [URL_ALPHABET[0]] * SHOWTIME_FILTER_MASK_WIDTH
    for index in range(SHOWTIME_FILTER_MASK_WIDTH - 1, -1, -1):
        digits[index] = URL_ALPHABET[remaining % len(URL_ALPHABET)]
        remaining //= len(URL_ALPHABET)
    return "".join(digits)


def build_movie_showtime_path(
    movie_code: str | None,
    city: str,
    showing_date: str,
    filter_mask: int = 0,
) -> str:
    code = _text(movie_code)
    if not MOVIE_CODE_PATTERN.fullmatch(code):
        return "/showtimes"
    plain_path = f"/{code}"
    parsed_date = _parse_date(showing_date)
    city_code = CITY_CODE_BY_NAME.get(city)
    if parsed_date is None or parsed_date.isoformat() != _text(showing_date) or city_code is None:
        return plain_path
    filter_code = ALL_FILTERS_SHORTCUT if filter_mask == 0 else _encode_filter_mask(filter_mask)
    if filter_code is None:
        filter_code = ALL_FILTERS_SHORTCUT
    return f"/{code}{city_code}{encode_date_code(parsed_date)}{filter_code}?date={parsed_date.isoformat()}"


def build_ticket_alert_path(
    movie_code: str | None,
    city: str,
    showing_date: str,
    cinema_today: date,
    filter_exclusions: dict[str, Any] | None = None,
    filter_mask: int | None = None,
) -> str:
    resolved_mask = filter_mask if filter_mask is not None else filter_mask_from_exclusions(filter_exclusions)
    return build_movie_showtime_path(movie_code, city, showing_date, resolved_mask)


def build_ticket_alert_url(
    item: "DeliveryItem",
    site_url: str,
    cinema_today: date,
) -> str:
    path = build_ticket_alert_path(
        item.movie_code,
        item.city,
        item.date,
        cinema_today,
        filter_mask=item.filter_mask,
    )
    return f"{safe_site_url(site_url)}{path}"


def movie_showtime_share_key(
    movie_code: str,
    city: str,
    showing_date: str,
    filter_mask: int,
) -> tuple[str, str, str, int]:
    return (_text(movie_code), _text(city), _text(showing_date), filter_mask)


def is_public_route_path(path: str, *, movie_code: str | None = None) -> bool:
    return bool(
        PUBLIC_ROUTE_PATH_PATTERN.fullmatch(path)
        or (movie_code and MOVIE_CODE_PATTERN.fullmatch(movie_code) and path == f"/{movie_code}")
    )


def create_public_route_link_paths(
    http_client: Any,
    *,
    base_url: str,
    internal_secret: str,
    movie_codes: tuple[str, ...] | list[str] = (),
    page_paths: tuple[str, ...] | list[str] = (),
    shares: tuple[dict[str, Any], ...] | list[dict[str, Any]] = (),
) -> dict[str, list[str]]:
    """Resolve notification destinations to canonical movie or opaque site paths."""
    if not base_url or not internal_secret:
        raise RuntimeError("Public notification links require the internal route API.")
    api = urlsplit(base_url)
    try:
        api_port = api.port
    except ValueError as exc:
        raise ValueError("The internal route API origin is invalid.") from exc
    if (
        not api.hostname
        or api.username
        or api.password
        or api.query
        or api.fragment
        or api.path not in ("", "/")
        or (api.scheme != "https" and not (
            api.scheme == "http" and api.hostname in ("localhost", "127.0.0.1", "::1")
        ))
        or (api_port is not None and not 1 <= api_port <= 65535)
    ):
        raise ValueError("The internal route API must be a secure origin.")
    if not (movie_codes or page_paths or shares):
        return {"moviePaths": [], "pagePaths": [], "sharePaths": []}

    inputs = {
        "movieCodes": list(movie_codes),
        "pagePaths": list(page_paths),
        "shares": list(shares),
    }
    output = {"moviePaths": [], "pagePaths": [], "sharePaths": []}
    offsets = {name: 0 for name in inputs}
    response_names = {
        "movieCodes": "moviePaths",
        "pagePaths": "pagePaths",
        "shares": "sharePaths",
    }
    endpoint = base_url.rstrip("/") + "/api/internal/public-route-links"
    while any(offsets[name] < len(values) for name, values in inputs.items()):
        chunk: dict[str, list[Any]] = {name: [] for name in inputs}
        remaining = 100
        for name, values in inputs.items():
            count = min(remaining, len(values) - offsets[name])
            if count > 0:
                chunk[name] = values[offsets[name] : offsets[name] + count]
                offsets[name] += count
                remaining -= count
            if remaining == 0:
                break

        response = http_client.post(
            endpoint,
            headers={"Authorization": f"Bearer {internal_secret}"},
            json=chunk,
            timeout=(5, 20),
            allow_redirects=False,
        )
        if int(getattr(response, "status_code", 0) or 0) != 200:
            raise RuntimeError("Opaque public notification links could not be created.")
        try:
            body = response.json()
            data = body.get("data") if isinstance(body, dict) else None
            if not isinstance(data, dict):
                raise ValueError("missing data")
            for input_name, output_name in response_names.items():
                requested = chunk[input_name]
                paths = data.get(output_name)
                if (
                    not isinstance(paths, list)
                    or len(paths) != len(requested)
                ):
                    raise ValueError(f"invalid {output_name}")
                for path, destination in zip(paths, requested, strict=True):
                    if not isinstance(path, str):
                        raise ValueError(f"invalid {output_name}")
                    movie_code = destination if input_name == "movieCodes" else None
                    if not is_public_route_path(path, movie_code=movie_code):
                        raise ValueError(f"invalid {output_name}")
                output[output_name].extend(paths)
        except Exception as exc:
            raise RuntimeError("Opaque public notification links were invalid.") from exc
    return output


@dataclass(frozen=True)
class DeliveryItem:
    tmdb_id: int
    title: str
    city: str
    date: str
    ticket_href: str
    movie_code: str | None
    filter_mask: int = 0


@dataclass(frozen=True)
class DeliveryBatch:
    user_id: str
    delivery_id: str
    items: tuple[DeliveryItem, ...]


@dataclass(frozen=True)
class RenderedEmail:
    subject: str
    html: str
    text: str
    headers: dict[str, str] = field(default_factory=dict)


@dataclass(frozen=True)
class DispatchSummary:
    pending_subscriptions: int
    emails_sent: int
    movies_notified: int


@dataclass(frozen=True)
class TicketAlertConfig:
    resend_api_key: str
    from_email: str
    site_url: str
    recipient_api_url: str = ""
    internal_api_secret: str = ""

    @classmethod
    def from_environment(cls) -> "TicketAlertConfig":
        return cls(
            resend_api_key=os.environ.get("RESEND_API_KEY", "").strip(),
            from_email=os.environ.get("RESEND_FROM_EMAIL", DEFAULT_FROM_EMAIL).strip()
            or DEFAULT_FROM_EMAIL,
            recipient_api_url=os.environ.get("TICKET_ALERT_RECIPIENT_API_URL", "").strip(),
            internal_api_secret=os.environ.get("TICKET_ALERT_INTERNAL_API_SECRET", "").strip(),
            site_url=os.environ.get("SITE_URL", DEFAULT_SITE_URL).strip()
            or DEFAULT_SITE_URL,
        )


def delivery_item_from_snapshot(row: dict[str, Any]) -> DeliveryItem | None:
    tmdb_id = _positive_int(row.get("tmdb_id"))
    title = _text(row.get("delivery_title"))
    city = _text(row.get("delivery_city"))
    showing_date = _text(row.get("delivery_date"))
    ticket_href = _text(row.get("delivery_href"))
    movie_code = _text(row.get("delivery_movie_code")) or None
    filter_mask_value = row.get("delivery_filter_mask", 0)
    try:
        filter_mask = int(filter_mask_value)
    except (TypeError, ValueError):
        filter_mask = 0
    if not 0 <= filter_mask < 2**SHOWTIME_FILTER_BIT_COUNT:
        filter_mask = 0
    if not (
        tmdb_id
        and title
        and city
        and _parse_date(showing_date)
        and valid_ticket_href({"english_href": ticket_href})
    ):
        return None
    if movie_code and not MOVIE_CODE_PATTERN.fullmatch(movie_code):
        movie_code = None
    return DeliveryItem(
        tmdb_id=tmdb_id,
        title=title,
        city=city,
        date=showing_date,
        ticket_href=ticket_href,
        movie_code=movie_code,
        filter_mask=filter_mask,
    )


def _safe_header(value: str) -> str:
    return _text(value.replace("\r", " ").replace("\n", " "))


def _friendly_date(value: str) -> str:
    parsed = _parse_date(value)
    if parsed is None:
        return value
    return parsed.strftime("%B %d, %Y").replace(" 0", " ")


def render_ticket_alert_email(
    items: tuple[DeliveryItem, ...],
    site_url: str,
    public_route_paths: dict[tuple[Any, ...], str] | None = None,
) -> RenderedEmail:
    if not items:
        raise ValueError("A ticket alert email must contain at least one movie.")

    sorted_items = tuple(sorted(items, key=lambda item: (item.title.casefold(), item.tmdb_id)))
    if len(sorted_items) == 1:
        subject = f"Tickets for {_safe_header(sorted_items[0].title)} are now on sale!"
    else:
        subject = f"Tickets for {len(sorted_items)} movies are now on sale!"

    html_items: list[str] = []
    text_items: list[str] = []
    for item in sorted_items:
        if public_route_paths is None:
            raise RuntimeError("Opaque ticket alert destinations are required.")
        if MOVIE_CODE_PATTERN.fullmatch(_text(item.movie_code)):
            route_path = public_route_paths.get(movie_showtime_share_key(
                item.movie_code or "", item.city, item.date, item.filter_mask,
            ))
        else:
            route_path = public_route_paths.get(("page", "/showtimes"))
        if (
            not isinstance(route_path, str)
            or not PUBLIC_ROUTE_PATH_PATTERN.fullmatch(route_path)
        ):
            raise RuntimeError("An opaque ticket alert destination is missing.")
        movie_url = f"{safe_site_url(site_url)}{route_path}"
        title = escape(item.title)
        city = escape(item.city)
        friendly_date = escape(_friendly_date(item.date))
        escaped_url = escape(movie_url, quote=True)
        html_items.append(
            "".join(
                [
                    '<li style="margin:0 0 18px;">',
                    f'<strong style="font-size:17px;">{title}</strong><br>',
                    f'<span style="color:#685f72;">{city} · {friendly_date}</span><br>',
                    f'<a href="{escaped_url}" style="color:#7a3db8;font-weight:700;">View showtimes</a>',
                    "</li>",
                ]
            )
        )
        text_items.append(
            f"- {item.title} — {item.city}, {_friendly_date(item.date)}\n  View showtimes: {movie_url}"
        )

    count_intro = (
        f"Tickets for {sorted_items[0].title} are now on sale."
        if len(sorted_items) == 1
        else f"Tickets for {len(sorted_items)} movies you follow are now on sale."
    )
    html_body = "".join(
        [
            '<!doctype html><html><body style="margin:0;background:#f7f4fa;color:#211a29;font-family:Arial,sans-serif;">',
            '<div style="max-width:600px;margin:0 auto;padding:32px 22px;">',
            '<div style="background:#ffffff;border:1px solid #e5dcec;border-radius:18px;padding:28px;">',
            '<p style="margin:0 0 8px;color:#7a3db8;font-size:13px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;">Kartiseret</p>',
            '<h1 style="margin:0 0 20px;font-size:25px;line-height:1.2;">Tickets are on sale</h1>',
            f'<p style="margin:0 0 22px;line-height:1.55;">{escape(count_intro)}</p>',
            f'<ul style="margin:0;padding-left:22px;">{"".join(html_items)}</ul>',
            '<p style="margin:24px 0 0;color:#685f72;font-size:13px;line-height:1.5;">You requested this one-time alert on Kartiseret. You will not receive another email for these movies.</p>',
            "</div></div></body></html>",
        ]
    )
    text_body = "\n\n".join(
        [
            "Kartiseret — Tickets are on sale",
            count_intro,
            "\n".join(text_items),
            "You requested this one-time alert on Kartiseret. You will not receive another email for these movies.",
        ]
    )
    return RenderedEmail(subject=subject, html=html_body, text=text_body)


def create_ticket_alert_route_paths(
    http_client: Any,
    config: TicketAlertConfig,
    items: tuple[DeliveryItem, ...],
) -> dict[tuple[Any, ...], str]:
    shares: list[dict[str, Any]] = []
    share_keys: list[tuple[str, str, str, int]] = []
    page_paths: list[str] = []
    for item in sorted(items, key=lambda value: (value.title.casefold(), value.tmdb_id)):
        if MOVIE_CODE_PATTERN.fullmatch(_text(item.movie_code)):
            shares.append({
                "tmdbId": str(item.tmdb_id),
                "movieCode": item.movie_code,
                "city": item.city,
                "date": item.date,
                "filterMask": item.filter_mask,
                "excludedCinemaIds": [],
            })
            share_keys.append(movie_showtime_share_key(
                item.movie_code or "", item.city, item.date, item.filter_mask,
            ))
        elif "/showtimes" not in page_paths:
            page_paths.append("/showtimes")
    links = create_public_route_link_paths(
        http_client,
        base_url=config.recipient_api_url,
        internal_secret=config.internal_api_secret,
        page_paths=page_paths,
        shares=shares,
    )
    output: dict[tuple[Any, ...], str] = {
        key: path
        for key, path in zip(share_keys, links["sharePaths"], strict=True)
    }
    if page_paths:
        output[("page", "/showtimes")] = links["pagePaths"][0]
    return output


class NoCanonicalEmail(ValueError):
    """The recipient service confirmed that this account cannot receive email."""


def get_canonical_app_email(
    http_client: Any, *, base_url: str, secret: str, user_id: str
) -> str:
    UUID(user_id)
    target = urlsplit(base_url)
    if (
        not base_url or not secret or target.username or target.password
        or target.query or target.fragment or target.path not in ("", "/")
        or not target.hostname
        or (target.scheme != "https" and not (
            target.scheme == "http" and target.hostname in ("localhost", "127.0.0.1", "::1")
        ))
    ):
        raise RuntimeError("A valid recipient API origin and internal credential are required.")
    response = http_client.post(
        base_url.rstrip("/") + "/api/internal/ticket-alert-recipients",
        headers={"Authorization": f"Bearer {secret}", "Content-Type": "application/json"},
        json={"userIds": [user_id]}, timeout=(5, 15), allow_redirects=False,
    )
    if response.status_code != 200:
        raise RuntimeError("Canonical recipient lookup failed.")
    body = response.json()
    rows = body.get("data") if isinstance(body, dict) and body.get("error") is None else None
    if not isinstance(rows, list):
        raise ValueError("Canonical recipient response is invalid.")
    matches = [row for row in rows if isinstance(row, dict) and row.get("id") == user_id]
    if len(matches) != 1 or matches[0].get("emailVerified") is not True:
        raise NoCanonicalEmail("The account has no verified canonical recipient.")
    email = matches[0].get("email")
    if not isinstance(email, str) or not EMAIL_PATTERN.fullmatch(email) or "\r" in email or "\n" in email:
        raise NoCanonicalEmail("The account has no deliverable canonical recipient.")
    return email


def send_resend_email(
    http_client: Any,
    *,
    api_key: str,
    from_email: str,
    to_email: str,
    delivery_id: str,
    email: RenderedEmail,
    idempotency_prefix: str = "ticket-alert",
) -> str:
    if not api_key:
        raise RuntimeError("RESEND_API_KEY is required for email delivery.")
    if "\r" in from_email or "\n" in from_email or not from_email.strip():
        raise ValueError("RESEND_FROM_EMAIL is invalid.")

    response = http_client.post(
        RESEND_ENDPOINT,
        headers={
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
            "Idempotency-Key": f"{idempotency_prefix}-{delivery_id}",
        },
        json={
            "from": from_email,
            "to": [to_email],
            "subject": email.subject,
            "html": email.html,
            "text": email.text,
            **({"headers": email.headers} if email.headers else {}),
        },
        timeout=20,
    )
    status_code = int(getattr(response, "status_code", 0) or 0)
    if status_code < 200 or status_code >= 300:
        response_text = _text(getattr(response, "text", ""))[:500]
        suffix = f": {response_text}" if response_text else ""
        raise RuntimeError(f"Resend returned HTTP {status_code}{suffix}")

    try:
        response_payload = response.json()
    except Exception as exc:
        raise RuntimeError("Resend returned an invalid JSON response.") from exc
    resend_id = _text(
        response_payload.get("id") if isinstance(response_payload, dict) else None
    )
    if not resend_id:
        raise RuntimeError("Resend did not return an email ID.")
    return resend_id


class SupabaseTicketAlertRepository:
    def __init__(self, supabase_client: Any, *, recipient_api_url: str = "", internal_api_secret: str = "", http_client: Any = requests):
        self.supabase = supabase_client
        self.recipient_api_url = recipient_api_url
        self.internal_api_secret = internal_api_secret
        self.http_client = http_client
        self._recipient_cache: dict[str, str] = {}

    @staticmethod
    def _response_rows(response: Any) -> list[dict[str, Any]]:
        data = getattr(response, "data", None)
        if isinstance(data, dict):
            return [data]
        if isinstance(data, list):
            return [row for row in data if isinstance(row, dict)]
        return []

    @staticmethod
    def _collect_pages(
        query_for_range: Callable[[int, int], Any],
        page_size: int = 500,
    ) -> list[dict[str, Any]]:
        rows: list[dict[str, Any]] = []
        start = 0
        while True:
            response = query_for_range(start, start + page_size - 1).execute()
            page_rows = list(response.data or [])
            rows.extend(page_rows)
            if len(page_rows) < page_size:
                return rows
            start += page_size

    def load_pending_subscriptions(self) -> list[dict[str, Any]]:
        columns = ",".join(
            [
                "user_id",
                "tmdb_id",
                "criteria_overrides",
                "created_at",
                "notified_at",
                "delivery_id",
                "delivery_title",
                "delivery_city",
                "delivery_date",
                "delivery_href",
                "delivery_movie_code",
                "delivery_filter_mask",
                "delivery_attempts",
                "last_delivery_attempt_at",
            ]
        )
        return self._collect_pages(
            lambda start, end: self.supabase.table(TICKET_ALERTS_TABLE)
            .select(columns)
            .is_("notified_at", "null")
            .order("created_at")
            .order("user_id")
            .order("tmdb_id")
            .range(start, end)
        )

    def _load_rows_for_ids(
        self,
        table_name: str,
        columns: str,
        tmdb_ids: list[int],
        *,
        earliest_date: str | None = None,
    ) -> list[dict[str, Any]]:
        rows: list[dict[str, Any]] = []
        for start in range(0, len(tmdb_ids), 150):
            chunk = tmdb_ids[start : start + 150]

            def query_for_range(page_start: int, page_end: int):
                query = (
                    self.supabase.table(table_name)
                    .select(columns)
                    .in_("tmdb_id", chunk)
                )
                if earliest_date is not None:
                    query = query.gte("date_of_showing", earliest_date)
                order_column = (
                    "id"
                    if table_name in {SHOWTIMES_TABLE, "finalSoons"}
                    else "tmdb_id"
                )
                return query.order(order_column).range(page_start, page_end)

            rows.extend(self._collect_pages(query_for_range))
        return rows

    def load_showtimes(
        self, tmdb_ids: list[int], earliest_date: str
    ) -> list[dict[str, Any]]:
        return self._load_rows_for_ids(
            SHOWTIMES_TABLE,
            "tmdb_id,english_title,screening_city,date_of_showing,showtime,cinema,english_href,hebrew_href,screening_type,screening_tech,dub_language",
            tmdb_ids,
            earliest_date=earliest_date,
        )

    def load_titles(self, tmdb_ids: list[int]) -> dict[int, str]:
        titles: dict[int, str] = {}
        for table_name in ("finalSoons", "finalMovies"):
            rows = self._load_rows_for_ids(
                table_name, "tmdb_id,english_title", tmdb_ids
            )
            for row in rows:
                tmdb_id = _positive_int(row.get("tmdb_id"))
                title = _text(row.get("english_title"))
                if tmdb_id and title:
                    titles[tmdb_id] = title
        return titles

    def load_movie_codes(self, tmdb_ids: list[int]) -> dict[int, str]:
        codes: dict[int, str] = {}
        rows = self._load_rows_for_ids(
            MOVIE_CODES_TABLE, "tmdb_id,movie_code", tmdb_ids
        )
        for row in rows:
            tmdb_id = _positive_int(row.get("tmdb_id"))
            movie_code = _text(row.get("movie_code"))
            if tmdb_id and MOVIE_CODE_PATTERN.fullmatch(movie_code):
                codes[tmdb_id] = movie_code
        return codes

    def load_ticket_alert_preferences(self, user_ids: list[str]) -> dict[str, dict[str, Any]]:
        preferences: dict[str, dict[str, Any]] = {}
        for start in range(0, len(user_ids), 150):
            chunk = user_ids[start : start + 150]
            response = (
                self.supabase.table("ticket_alert_preferences")
                .select("user_id,cities,filter_exclusions")
                .in_("user_id", chunk)
                .execute()
            )
            for row in self._response_rows(response):
                user_id = _text(row.get("user_id"))
                if user_id:
                    preferences[user_id] = {
                        "cities": row.get("cities"),
                        "filters": row.get("filter_exclusions") or {},
                    }
        return preferences

    def claim_delivery(
        self,
        user_id: str,
        delivery_id: str,
        items: tuple[DeliveryItem, ...],
    ) -> list[dict[str, Any]]:
        # PostgREST updates can return their representation directly. Each
        # guarded update is one item in the user's delivery batch; the shared
        # delivery_id makes a partial REST failure recoverable on the next run.
        claimed_rows: list[dict[str, Any]] = []
        for item in items:
            response = (
                self.supabase.table(TICKET_ALERTS_TABLE)
                .update(
                    {
                        "delivery_id": delivery_id,
                        "delivery_title": item.title,
                        "delivery_city": item.city,
                        "delivery_date": item.date,
                        "delivery_href": item.ticket_href,
                        "delivery_movie_code": item.movie_code,
                        "delivery_filter_mask": item.filter_mask,
                        "last_delivery_error": None,
                    },
                    returning="representation",
                )
                .eq("user_id", user_id)
                .eq("tmdb_id", item.tmdb_id)
                .is_("notified_at", "null")
                .is_("delivery_id", "null")
                .execute()
            )
            item_rows = self._response_rows(response)
            if not item_rows:
                raise RuntimeError(
                    f"Could not claim ticket alert movie {item.tmdb_id} "
                    "for the delivery batch."
                )
            claimed_rows.extend(item_rows)
        return claimed_rows

    def record_attempt(self, user_id: str, delivery_id: str) -> None:
        response = (
            self.supabase.table(TICKET_ALERTS_TABLE)
            .select("tmdb_id,delivery_attempts")
            .eq("user_id", user_id)
            .eq("delivery_id", delivery_id)
            .is_("notified_at", "null")
            .execute()
        )
        rows = self._response_rows(response)
        if not rows:
            raise RuntimeError("The ticket alert delivery batch is no longer pending.")

        attempted_at = datetime.now(JERUSALEM_TIME_ZONE).isoformat()
        updated_count = 0
        for row in rows:
            tmdb_id = _positive_int(row.get("tmdb_id"))
            attempts = int(row.get("delivery_attempts") or 0)
            if tmdb_id is None:
                continue

            update_response = (
                self.supabase.table(TICKET_ALERTS_TABLE)
                .update(
                    {
                        "delivery_attempts": attempts + 1,
                        "last_delivery_attempt_at": attempted_at,
                        "last_delivery_error": None,
                    },
                    returning="representation",
                )
                .eq("user_id", user_id)
                .eq("tmdb_id", tmdb_id)
                .eq("delivery_id", delivery_id)
                .eq("delivery_attempts", attempts)
                .is_("notified_at", "null")
                .execute()
            )
            updated_count += len(self._response_rows(update_response))

        if updated_count != len(rows):
            raise RuntimeError(
                "Could not record every attempt in the ticket alert delivery batch."
            )

    def canonical_email(self, user_id: str) -> str:
        if user_id not in self._recipient_cache:
            self._recipient_cache[user_id] = get_canonical_app_email(
                self.http_client, base_url=self.recipient_api_url,
                secret=self.internal_api_secret, user_id=user_id,
            )
        return self._recipient_cache[user_id]

    def mark_success(
        self,
        user_id: str,
        delivery_id: str,
        resend_email_id: str,
        delivered_at: datetime,
    ) -> None:
        (
            self.supabase.table(TICKET_ALERTS_TABLE)
            .update(
                {
                    "notified_at": delivered_at.isoformat(),
                    "resend_email_id": resend_email_id,
                    "last_delivery_error": None,
                }
            )
            .eq("user_id", user_id)
            .eq("delivery_id", delivery_id)
            .is_("notified_at", "null")
            .execute()
        )

    def mark_failure(self, user_id: str, delivery_id: str, error: str) -> None:
        safe_error = _text(error)[:2_000] or "Unknown ticket alert delivery failure"
        (
            self.supabase.table(TICKET_ALERTS_TABLE)
            .update({"last_delivery_error": safe_error})
            .eq("user_id", user_id)
            .eq("delivery_id", delivery_id)
            .is_("notified_at", "null")
            .execute()
        )


class TicketAlertDispatcher:
    driver = None

    def __init__(
        self,
        run_id: int,
        *,
        repository: Any | None = None,
        http_client: Any = requests,
        config: TicketAlertConfig | None = None,
        now_factory: Callable[[], datetime] | None = None,
        delivery_id_factory: Callable[[], Any] = uuid4,
    ):
        self.run_id = run_id
        self.http_client = http_client
        self.config = config or TicketAlertConfig.from_environment()
        self.now_factory = now_factory or (lambda: datetime.now(JERUSALEM_TIME_ZONE))
        self.delivery_id_factory = delivery_id_factory
        if repository is None:
            supabase_url = os.environ.get("SUPABASE_URL", "").strip()
            service_role_key = os.environ.get(
                "SUPABASE_SERVICE_ROLE_KEY", ""
            ).strip()
            if not supabase_url or not service_role_key:
                raise RuntimeError(
                    "SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required for ticket alerts."
                )
            repository = SupabaseTicketAlertRepository(
                create_client(supabase_url, service_role_key),
                recipient_api_url=self.config.recipient_api_url,
                internal_api_secret=self.config.internal_api_secret,
                http_client=self.http_client,
            )
        self.repository = repository

    @staticmethod
    def _retry_batches(
        pending_rows: list[dict[str, Any]],
    ) -> list[DeliveryBatch]:
        groups: dict[tuple[str, str], list[dict[str, Any]]] = {}
        for row in pending_rows:
            user_id = _text(row.get("user_id"))
            delivery_id = _text(row.get("delivery_id"))
            if user_id and delivery_id:
                groups.setdefault((user_id, delivery_id), []).append(row)

        earliest_by_user: dict[str, tuple[str, list[dict[str, Any]]]] = {}
        for (user_id, delivery_id), rows in groups.items():
            created_at = min(_text(row.get("created_at")) for row in rows)
            current = earliest_by_user.get(user_id)
            if current is None or (created_at, delivery_id) < (
                min(_text(row.get("created_at")) for row in current[1]),
                current[0],
            ):
                earliest_by_user[user_id] = (delivery_id, rows)

        batches: list[DeliveryBatch] = []
        for user_id, (delivery_id, rows) in sorted(earliest_by_user.items()):
            parsed_items = [delivery_item_from_snapshot(row) for row in rows]
            items = (
                tuple(item for item in parsed_items if item is not None)
                if all(item is not None for item in parsed_items)
                else ()
            )
            batches.append(
                DeliveryBatch(
                    user_id=user_id,
                    delivery_id=delivery_id,
                    items=items,
                )
            )
        return batches

    def _enrich_retry_movie_codes(
        self, batches: list[DeliveryBatch]
    ) -> list[DeliveryBatch]:
        missing_tmdb_ids = sorted(
            {
                item.tmdb_id
                for batch in batches
                for item in batch.items
                if not item.movie_code
            }
        )
        loader = getattr(self.repository, "load_movie_codes", None)
        if not missing_tmdb_ids or not callable(loader):
            return batches

        try:
            movie_codes = loader(missing_tmdb_ids)
        except Exception:
            # Old claimed rows must remain deliverable even if enrichment fails.
            return batches

        return [
            replace(
                batch,
                items=tuple(
                    replace(
                        item,
                        movie_code=item.movie_code
                        or movie_codes.get(item.tmdb_id),
                    )
                    for item in batch.items
                ),
            )
            for batch in batches
        ]

    def _new_batches(
        self,
        pending_rows: list[dict[str, Any]],
        retry_user_ids: set[str],
        now: datetime,
    ) -> list[DeliveryBatch]:
        unclaimed_rows = [
            row
            for row in pending_rows
            if not _text(row.get("delivery_id"))
            and _text(row.get("user_id")) not in retry_user_ids
        ]
        tmdb_ids = sorted(
            {
                tmdb_id
                for tmdb_id in (
                    _positive_int(row.get("tmdb_id")) for row in unclaimed_rows
                )
                if tmdb_id is not None
            }
        )
        user_ids = sorted(
            {_text(row.get("user_id")) for row in unclaimed_rows if row.get("user_id")}
        )
        if not tmdb_ids or not user_ids:
            return []

        showtime_rows = self.repository.load_showtimes(
            tmdb_ids, get_cinema_date(now).isoformat()
        )
        titles = self.repository.load_titles(tmdb_ids)
        movie_codes = self.repository.load_movie_codes(tmdb_ids)
        alert_preferences = self.repository.load_ticket_alert_preferences(user_ids)
        showtimes_by_tmdb: dict[int, list[dict[str, Any]]] = {}
        for row in showtime_rows:
            tmdb_id = _positive_int(row.get("tmdb_id"))
            if tmdb_id:
                showtimes_by_tmdb.setdefault(tmdb_id, []).append(row)

        items_by_user: dict[str, list[DeliveryItem]] = {}
        for subscription in unclaimed_rows:
            user_id = _text(subscription.get("user_id"))
            tmdb_id = _positive_int(subscription.get("tmdb_id"))
            if not user_id or not tmdb_id:
                continue
            criteria = resolve_ticket_alert_criteria(
                alert_preferences.get(user_id),
                subscription.get("criteria_overrides"),
            )
            linked_showtime = select_linked_showtime(
                showtimes_by_tmdb.get(tmdb_id, []),
                now,
                criteria,
            )
            if linked_showtime is None:
                continue
            title = linked_showtime.title or titles.get(tmdb_id, "")
            if not title:
                continue
            items_by_user.setdefault(user_id, []).append(
                DeliveryItem(
                    tmdb_id=tmdb_id,
                    title=title,
                    city=linked_showtime.city,
                    date=linked_showtime.date,
                    ticket_href=linked_showtime.ticket_href,
                    movie_code=movie_codes.get(tmdb_id),
                    filter_mask=filter_mask_from_exclusions(criteria["filters"]),
                )
            )

        batches: list[DeliveryBatch] = []
        for user_id, items in sorted(items_by_user.items()):
            delivery_id = str(self.delivery_id_factory())
            deduped_items = tuple(
                sorted(
                    {item.tmdb_id: item for item in items}.values(),
                    key=lambda item: (item.title.casefold(), item.tmdb_id),
                )
            )
            claimed_rows = self.repository.claim_delivery(
                user_id, delivery_id, deduped_items
            )
            parsed_claimed_items = [
                delivery_item_from_snapshot(row) for row in claimed_rows
            ]
            claimed_items = (
                tuple(
                    item for item in parsed_claimed_items if item is not None
                )
                if all(item is not None for item in parsed_claimed_items)
                else ()
            )
            if claimed_rows:
                batches.append(
                    DeliveryBatch(
                        user_id=user_id,
                        delivery_id=delivery_id,
                        items=claimed_items,
                    )
                )
        return batches

    def dispatch(self) -> DispatchSummary:
        now = _jerusalem_now(self.now_factory())
        pending_rows = self.repository.load_pending_subscriptions()
        retry_batches = self._enrich_retry_movie_codes(
            self._retry_batches(pending_rows)
        )
        retry_user_ids = {
            batch.user_id for batch in retry_batches if batch.user_id is not None
        }
        new_batches = self._new_batches(pending_rows, retry_user_ids, now)
        batches = retry_batches + new_batches
        emails_sent = 0
        movies_notified = 0
        failures: list[str] = []

        for batch in progress_items(batches, "delivery batches"):
            try:
                self.repository.record_attempt(batch.user_id, batch.delivery_id)
                if not batch.items:
                    raise RuntimeError(
                        "The ticket alert delivery snapshot is incomplete."
                    )
                to_email = self.repository.canonical_email(batch.user_id)
                public_route_paths = create_ticket_alert_route_paths(
                    self.http_client, self.config, batch.items
                )
                rendered_email = render_ticket_alert_email(
                    batch.items,
                    self.config.site_url,
                    public_route_paths,
                )
                resend_email_id = send_resend_email(
                    self.http_client,
                    api_key=self.config.resend_api_key,
                    from_email=self.config.from_email,
                    to_email=to_email,
                    delivery_id=batch.delivery_id,
                    email=rendered_email,
                )
                self.repository.mark_success(
                    batch.user_id,
                    batch.delivery_id,
                    resend_email_id,
                    now,
                )
                emails_sent += 1
                movies_notified += len(batch.items)
            except Exception as exc:
                error_message = f"{type(exc).__name__}: {exc}"
                try:
                    self.repository.mark_failure(
                        batch.user_id, batch.delivery_id, error_message
                    )
                except Exception as mark_exc:
                    error_message = (
                        f"{error_message}; could not record failure: "
                        f"{type(mark_exc).__name__}: {mark_exc}"
                    )
                failures.append(f"{batch.delivery_id}: {error_message}")

        if failures:
            raise RuntimeError(
                f"Ticket alert delivery failed for {len(failures)} batch(es): "
                + " | ".join(failures)
            )

        return DispatchSummary(
            pending_subscriptions=len(pending_rows),
            emails_sent=emails_sent,
            movies_notified=movies_notified,
        )

    def dataRun(self) -> None:
        summary = self.dispatch()
        print(
            "Ticket alerts: "
            f"pending={summary.pending_subscriptions}, "
            f"emails={summary.emails_sent}, "
            f"movies={summary.movies_notified}",
            flush=True,
        )
