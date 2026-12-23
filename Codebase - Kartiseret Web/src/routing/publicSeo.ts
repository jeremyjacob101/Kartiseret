import { getShowtimesCityFromPath } from "@kartiseret/contracts/showtime-routes";
import type { PublicCinemaPageData } from "@kartiseret/contracts/public-data";
import { localizePathname } from "../i18n/localeRouting.js";
import type { Movie } from "@kartiseret/contracts/movies";

const SITE_ORIGIN = "https://seret.site";
type Language = "en" | "he";
const HEBREW_CITY_NAMES: Readonly<Record<string, string>> = {
  Afula: "עפולה",
  Acre: "עכו",
  Ashdod: "אשדוד",
  Ashkelon: "אשקלון",
  Ayalon: "איילון",
  "Bat Yam": "בת ים",
  "Beer Sheva": "באר שבע",
  Carmiel: "כרמיאל",
  Chadera: "חדרה",
  "Even Yehuda": "אבן יהודה",
  Givatayim: "גבעתיים",
  Givataim: "גבעתיים",
  Glilot: "גלילות",
  Haifa: "חיפה",
  Herziliya: "הרצליה",
  Jerusalem: "ירושלים",
  "Kfar Saba": "כפר סבא",
  "Kiryat Bialik": "קריית ביאליק",
  "Kiryat Ono": "קריית אונו",
  Modiin: "מודיעין",
  Nahariya: "נהריה",
  Netanya: "נתניה",
  Omer: "עומר",
  "Petach Tikvah": "פתח תקווה",
  Raanana: "רעננה",
  "Ramat HaSharon": "רמת השרון",
  "Ramat Hasharon": "רמת השרון",
  Rehovot: "רחובות",
  "Rishon Letzion": "ראשון לציון",
  "Tel Aviv": "תל אביב",
  "Zichron Yaakov": "זכרון יעקב",
  Holon: "חולון",
};

function localizeCinemaName(name: string): string {
  const venue = /^(.+) Cinematheque$/.exec(name);
  if (venue) return `סינמטק ${HEBREW_CITY_NAMES[venue[1]] ?? venue[1]}`;
  let localized = name;
  for (const [english, hebrew] of [
    ["Cinema City", "סינמה סיטי"],
    ["Planet Cinema", "פלאנט סינמה"],
    ["Yes Planet", "יס פלאנט"],
    ["Hot Cinema", "הוט סינמה"],
    ["MovieLand", "מובילנד"],
    ["Lev Cinema", "לב סינמה"],
    ["Rav Hen", "רב חן"],
    ["Jaffa Cinema", "קולנוע יפו"],
    ["Sam Spiegel Cinema", "קולנוע סם שפיגל"],
  ] as const) {
    localized = localized.replaceAll(english, hebrew);
  }
  for (const [english, hebrew] of Object.entries(HEBREW_CITY_NAMES)) {
    localized = localized.replaceAll(english, hebrew);
  }
  return localized;
}

export function listingSeo(
  path: string,
  language: Language,
  movies: readonly Movie[] = [],
) {
  const he = language === "he";
  const city = getShowtimesCityFromPath(path);
  const local = city && (HEBREW_CITY_NAMES[city] ?? city);
  let jsonLd: unknown;
  let title: string, description: string;
  if (path === "/") {
    title = he
      ? "סרטים והקרנות בישראל | כרטיסרט"
      : "Kartiseret — Movie showtimes across Israel";
    description = he
      ? "חיפוש הקרנות לפי עיר ובית קולנוע, סרטים שעולים בקרוב ותוכניות הסינמטקים ברחבי ישראל."
      : "Find movie showtimes in Israel by city and cinema, explore upcoming releases and browse cinematheque programs.";
    jsonLd = {
      "@context": "https://schema.org",
      "@graph": [
        {
          "@type": "WebSite",
          name: he ? "כרטיסרט" : "Kartiseret",
          url: SITE_ORIGIN + localizePathname("/", language),
        },
        {
          "@type": "Organization",
          name: "Kartiseret",
          url: SITE_ORIGIN + localizePathname("/", language),
          logo: SITE_ORIGIN + "/logos/kartiseret1.svg",
        },
      ],
    };
  } else if (path === "/movies" || path === "/soons") {
    const soon = path === "/soons";
    title = soon
      ? he
        ? "סרטים בקרוב בישראל | כרטיסרט"
        : "Coming soon movies in Israel | Kartiseret"
      : he
        ? "סרטים שמוצגים כעת בישראל | כרטיסרט"
        : "Movies showing in Israel | Kartiseret";
    description = soon
      ? he
        ? "סרטים שיעלו בקרוב בבתי הקולנוע בישראל ותאריכי יציאה שאושרו."
        : "Explore upcoming movies and confirmed Israeli cinema release dates where available."
      : he
        ? "עיון בסרטים שמוקרנים כעת בבתי קולנוע בישראל."
        : "Browse movies showing at cinemas across Israel.";
    jsonLd = {
      "@context": "https://schema.org",
      "@type": "ItemList",
      itemListElement: movies
        .filter((m) => m.movieCode)
        .slice(0, 80)
        .map((m, i) => ({
          "@type": "ListItem",
          position: i + 1,
          url: SITE_ORIGIN + localizePathname("/" + m.movieCode, language),
          name: (he && m.hebrewTitle?.trim()) || m.title,
        })),
    };
  } else if (path === "/cinematheques") {
    title = he
      ? "הקרנות בסינמטקים בישראל | כרטיסרט"
      : "Cinematheque movie showtimes | Kartiseret";
    description = he
      ? "לוחות הקרנה בסינמטקים ברחבי ישראל לפי עיר, סרט ותאריך."
      : "Explore cinematheque programs in Israel by city, film and screening date.";
  } else if (city) {
    title = he
      ? `הקרנות סרטים ב${local} | כרטיסרט`
      : `Movie showtimes in ${city} — Now Playing | Kartiseret`;
    description = he
      ? `לצפייה בסרטים שמוצגים כעת ב${local}, עם מועדי הקרנה לפי בית קולנוע.`
      : `Browse movies currently showing in ${city}, with screening times by cinema.`;
  } else {
    title = he
      ? "הקרנות סרטים ברחבי ישראל | כרטיסרט"
      : "Movie showtimes in Israel — Now Playing | Kartiseret";
    description = he
      ? "לצפייה בסרטים שמוצגים כעת בבתי קולנוע ברחבי ישראל, לפי עיר ובית קולנוע."
      : "Browse movies currently showing at cinemas across Israel, by city and cinema.";
  }
  return { title, description, canonicalPath: path, jsonLd };
}
export function cinemaSeo(
  cinema: PublicCinemaPageData,
  path: string,
  language: Language,
  alias?: string,
) {
  const he = language === "he";
  const name = he ? localizeCinemaName(cinema.displayName) : cinema.displayName;
  const city = he
    ? (HEBREW_CITY_NAMES[cinema.city] ?? cinema.city)
    : cinema.city;
  const address = cinema.address.trim();
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "MovieTheater",
    name,
    ...(alias
      ? {
          alternateName: alias,
        }
      : {}),
    url: `${SITE_ORIGIN}${localizePathname(path, language)}`,
    address: {
      "@type": "PostalAddress",
      ...(address ? { streetAddress: address } : {}),
      addressLocality: city,
      addressCountry: "IL",
    },
    geo: {
      "@type": "GeoCoordinates",
      latitude: cinema.latitude,
      longitude: cinema.longitude,
    },
  };

  return {
    title: he
      ? `${name} — הקרנות סרטים ב${city} | כרטיסרט`
      : `${name} showtimes in ${city} | Kartiseret`,
    description: he
      ? `עיון בהקרנות הסרטים הקרובות ב${name}, ${city}.`
      : `Browse upcoming movie showtimes at ${name} in ${city}.`,
    canonicalPath: path,
    jsonLd,
  };
}
export function filmSeo(
  movie: Movie,
  soon: boolean,
  language: Language,
  image?: string,
) {
  const he = language === "he";
  const name = (he && movie.hebrewTitle?.trim()) || movie.title;
  const label =
    name +
    (movie.year && movie.year > 0 && !name.endsWith(`(${movie.year})`)
      ? ` (${movie.year})`
      : "");
  const brand = he ? "כרטיסרט" : "Kartiseret";
  const path = "/" + movie.movieCode;
  let title = label;
  let copy: string;
  if (movie.noCurrentShowtimes) {
    copy = [
      movie.runtime
        ? String(movie.runtime) + (he ? " דקות." : " minutes.")
        : "",
      he ? "אין הקרנות כרגע בישראל." : "No current showtimes in Israel.",
    ]
      .filter(Boolean)
      .join(" ");
  } else if (soon && movie.releaseDate) {
    title += he ? " — תאריך יציאה בישראל" : " — Release date in Israel";
    copy = he
      ? `תאריך יציאה בישראל — ${movie.releaseDate}.`
      : `Israeli release scheduled for ${movie.releaseDate}.`;
  } else if (soon) {
    copy = he
      ? "טרם נקבע מועד יציאה בישראל."
      : "An Israeli release date has not been confirmed.";
  } else {
    title += he ? " — מועדי הקרנה בישראל" : " showtimes in Israel";
    copy = he
      ? "מידע על הקרנות בבתי קולנוע ברחבי ישראל."
      : "Check movie showtimes at cinemas across Israel.";
  }
  return {
    title: title + " | " + brand,
    description: label + ". " + copy,
    canonicalPath: path,
    jsonLd: {
      "@context": "https://schema.org",
      "@type": "Movie",
      name,
      ...(image ? { image } : {}),
      ...(movie.noCurrentShowtimes
        ? {
            description: label + ". " + copy,
            ...(movie.runtime ? { duration: "PT" + movie.runtime + "M" } : {}),
            ...(movie.originalRelease
              ? { datePublished: movie.originalRelease }
              : {}),
            ...(movie.hebrewTitle && movie.hebrewTitle !== movie.title
              ? { alternateName: he ? movie.title : movie.hebrewTitle }
              : {}),
          }
        : {}),
      ...(movie.genres.length ? { genre: movie.genres } : {}),
      url: SITE_ORIGIN + localizePathname(path, language),
    },
  };
}
