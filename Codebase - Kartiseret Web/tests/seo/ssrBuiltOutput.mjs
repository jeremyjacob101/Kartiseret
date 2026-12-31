import { addCalendarDays, buildMovieShowtimeShareUrl } from "@kartiseret/contracts/showtime-links";
import { DEFAULT_SHOWTIME_PREFERENCES } from "@kartiseret/contracts/showtime-preferences";
import { getShowtimesCityFromPath } from "@kartiseret/contracts/showtime-routes";
import { publicPageBootstrapSchema } from "@kartiseret/contracts/public-render";
import { CINEMA_IDENTITIES } from "@kartiseret/contracts/cinema-identities";
import { getCinemaDayDate } from "@kartiseret/contracts/showtime-day";
import { DEFAULT_LOCATION } from "@kartiseret/contracts/preferences";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { resolve } from "node:path";

export const { renderPublicApplication } =
  await import("../../dist-ssr/entry-server.js");
const cinemaIdentity = CINEMA_IDENTITIES.find(
  (identity) => identity.displayName === "Cinema City Jerusalem",
);
assert.ok(
  cinemaIdentity,
  "The SSR fixture requires a verified Jerusalem cinema.",
);

const isStandalone =
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
const renderedAt = isStandalone
  ? "2026-11-26T12:00:00.000Z"
  : new Date().toISOString();
const today = getCinemaDayDate(new Date(renderedAt));
const weekEnd = addCalendarDays(today, 6);
assert.ok(weekEnd);

const movie = {
  tmdbId: "101",
  movieCode: "Ab1",
  publicRouteCode: "movie000",
  imdbId: "tt1234567",
  rtId: "/m/sample_movie",
  lbId: "/film/sample-movie/",
  title: "SSR Test Movie",
  year: 2026,
  releaseDate: today,
  genres: ["Drama", "Comedy"],
  imageSrc: "https://images.example.test/poster.jpg",
  backdropSrc: "https://images.example.test/backdrop.jpg",
  trailerKey: "testTrailerKey",
  imdbRating: null,
  lbRating: null,
  lbVotes: null,
  tmdbRating: null,
  tmdbVotes: null,
  rtCriticRating: null,
  rtCriticVotes: null,
  rtAudienceRating: null,
  rtAudienceVotes: null,
  runtime: 125,
  popularity: 42.5,
  altOptions: [],
};
const comingSoonMovie = {
  ...movie,
  tmdbId: "102",
  movieCode: "Cd2",
  publicRouteCode: "soon0000",
  title: "SSR Coming Soon Movie",
};
const screening = {
  tmdbId: movie.tmdbId,
  screeningCity: DEFAULT_LOCATION,
  dateOfShowing: today,
  cinema: "Cinema City",
  showtime: "23:59",
  englishHref: "https://tickets.example.test/booking",
  hebrewHref: null,
  screeningTech: "2D",
  screeningType: "Regular",
  dubLanguage: null,
};

function route(code, kind, destinationId, renderPath, payload = {}) {
  return {
    code,
    destinationKey: `${kind}:${destinationId}`,
    kind,
    destinationId,
    payload,
    renderPath,
  };
}

const encodedUrl = buildMovieShowtimeShareUrl({
  movieCode: "Ab1",
  city: DEFAULT_LOCATION,
  date: today,
  filterMask: 0,
});
assert.ok(encodedUrl);
export const encodedPath = new URL(encodedUrl).pathname;

export const publicRouteFixtures = new Map([
  ["movie000", route("movie000", "movie", "Ab1", "/Ab1")],
  ["soon0000", route("soon0000", "movie", "Cd2", "/Cd2")],
  [
    "cinema00",
    route(
      "cinema00",
      "cinema",
      cinemaIdentity.id,
      `/__cinema/${cinemaIdentity.id}`,
    ),
  ],
  [
    "share000",
    route("share000", "share", "Ab1", encodedPath, {
      movieCode: "Ab1",
      city: DEFAULT_LOCATION,
      date: today,
      filterMask: 0,
      excludedCinemaIds: [],
    }),
  ],
]);

export const legacyPathToCode = new Map([
  ["/Ab1", "movie000"],
  ["/Cd2", "soon0000"],
]);
const theaters = {
  cities: [
    {
      name: DEFAULT_LOCATION,
      altSpellings: [],
      latitude: 31.78,
      longitude: 35.2,
      zoomLayer: 10,
      neighboringCities: [],
    },
  ],
  theaters: [
    {
      city: {
        name: DEFAULT_LOCATION,
        altSpellings: [],
        latitude: 31.78,
        longitude: 35.2,
        zoomLayer: 10,
        neighboringCities: [],
      },
      chain: "Cinema City",
      address: "1 Cinema Street",
      theaterName: cinemaIdentity.displayName,
      location: cinemaIdentity.locationKeys[0],
      lat: 31.78,
      lng: 35.2,
    },
  ],
};

export function makeBootstrap(pathname) {
  const route = publicRouteFixtures.get(pathname.slice(1));
  const renderPath = route?.renderPath ?? pathname;
  const showtimeCity =
    renderPath === "/showtimes"
      ? DEFAULT_LOCATION
      : getShowtimesCityFromPath(renderPath);
  return publicPageBootstrapSchema.parse({
    version: 1,
    pathname,
    ...(route
      ? {
          resolvedRoute: {
            route: {
              code: route.code,
              destinationKey: route.destinationKey,
              kind: route.kind,
              destinationId: route.destinationId,
              payload: route.payload,
            },
            renderPath: route.renderPath,
          },
        }
      : {}),
    renderedAt,
    publicationRevision: "7",
    catalogs: renderPath.startsWith("/Ab1")
      ? {}
      : {
          nowPlaying: {
            mode: "nowPlaying",
            movies: [movie],
            movieCodesStatus: "ready",
            publicationRevision: "7",
          },
          comingSoon: {
            mode: "comingSoon",
            movies: [comingSoonMovie],
            movieCodesStatus: "ready",
            publicationRevision: "7",
          },
        },
    theaters,
    ...(renderPath.startsWith("/Ab1")
      ? { movieDetail: { movie, mode: "nowPlaying" } }
      : {}),
    ...(showtimeCity
      ? {
          showtimeCity: {
            city: showtimeCity,
            startDate: today,
            endDate: weekEnd,
            showtimes: [{ ...screening, screeningCity: showtimeCity }],
          },
        }
      : {}),
    ...(renderPath === "/cinematheques"
      ? {
          cinematheques: {
            city: DEFAULT_LOCATION,
            publicationRevision: "7",
            data: {
              movies: [movie],
              movieCodesStatus: "ready",
              showtimes: [screening],
            },
          },
        }
      : {}),
    ...(renderPath === `/__cinema/${cinemaIdentity.id}` ||
    renderPath === "/cinemas/cinema-city-jerusalem"
      ? {
          cinema: {
            id: cinemaIdentity.id,
            displayName: cinemaIdentity.displayName,
            city: cinemaIdentity.city,
            address: "1 Cinema Street",
            mapUrl: "https://maps.example.test/cinema",
            latitude: 31.78,
            longitude: 35.2,
            screenings: [{ movie, screening }],
          },
        }
      : {}),
    ...(renderPath === "/Ab1"
      ? {
          targetedMovieShowtimes: {
            city: DEFAULT_LOCATION,
            date: today,
            tmdbId: movie.tmdbId,
            showtimes: [screening],
          },
        }
      : {}),
  });
}

// Test data only. No public writer or handler selects this representation.
export function compactFixture(page) {
  const { pathname, renderedAt, publicationRevision, language = "en" } = page;
  const { screenings, ...venue } = page.cinema;
  const byId = {};
  for (const { movie } of screenings) {
    const rank = page.catalogs.nowPlaying.movies.findIndex(
      (m) => m.tmdbId === movie.tmdbId,
    );
    byId[movie.tmdbId] = { movie, rank: rank < 0 ? null : rank };
  }
  return {
    version: 2,
    pathname,
    renderedAt,
    publicationRevision,
    language,
    coverage: {
      films: "full",
      ranking: "nowPlaying",
      screenings: "cinema",
      screeningCount: screenings.length,
    },
    films: { publicationRevision, byId },
    cinema: {
      ...venue,
      publicationRevision,
      screenings: screenings.map((row) => row.screening),
    },
  };
}

export const cases = [
  ["/", "Now Playing"],
  ["/movies", "SSR Test Movie"],
  ["/soons", "SSR Coming Soon Movie"],
  ["/showtimes", "SSR Test Movie"],
  ["/showtimes/jerusalem", "Movie showtimes in Jerusalem"],
  ["/cinematheques", "Cinematheque Showtimes"],
  ["/Ab1", "SSR Test Movie"],
  ["/movie000", "SSR Test Movie"],
  ["/cinema00", cinemaIdentity.displayName],
  ["/cinemas/cinema-city-jerusalem", cinemaIdentity.displayName],
  ["/share000", "SSR Test Movie"],
];

const catalogHeadings = {
  "/movies": "Now Playing in Israel",
  "/soons": "Coming Soon in Israel",
  "/showtimes": "All Showtimes in Israel",
};

if (isStandalone) {
  for (const [pathname, expectedContent] of cases) {
    const markup = await renderPublicApplication(makeBootstrap(pathname));
    assert.ok(
      markup.includes('class="app-shell"'),
      `${pathname} has the real app shell`,
    );
    assert.ok(
      markup.includes(expectedContent),
      `${pathname} has ${expectedContent}`,
    );
    if (["/Ab1", "/movie000", "/share000"].includes(pathname)) {
      const main = markup.match(/<main\b[^>]*>([\s\S]*?)<\/main>/)?.[1];
      assert.ok(
        main?.includes('class="movie-page"') && main.includes(expectedContent),
        `${pathname} renders the film in main before any reveal script runs`,
      );
    }
    const catalogHeading = catalogHeadings[pathname];
    if (catalogHeading) {
      assert.deepEqual(markup.match(/<h1\b[^>]*>[^<]*<\/h1>/g), [
        `<h1 class="section-kicker">${catalogHeading}</h1>`,
      ]);
      assert.ok(markup.includes('<h2 class="section-title">New Releases</h2>'));
      assert.ok(!markup.includes("poster-grid-page-heading"));
    }
    if (pathname === "/showtimes") {
      const posters = markup.match(
        /<img\b[^>]*class="all-showtimes-poster"[^>]*>/g,
      );
      assert.ok(
        posters?.length,
        "Showtimes renders its movie poster before hydration",
      );
      assert.match(posters[0], /fetchPriority="high"/i);
      assert.ok(
        posters
          .slice(1)
          .every((poster) => !/fetchPriority="high"/i.test(poster)),
      );
      assert.match(
        markup,
        /<link\b[^>]*rel="preload"[^>]*fetchPriority="high"[^>]*poster\.jpg[^>]*>|<link\b[^>]*rel="preload"[^>]*poster\.jpg[^>]*fetchPriority="high"[^>]*>/i,
      );
    }
    if (pathname === "/") {
      assert.ok(
        markup.includes('href="/movies"'),
        "Home links directly to Now Playing before hydration",
      );
      assert.ok(
        markup.includes('href="/Ab1"'),
        "Home links to the permanent movie route before hydration",
      );
      assert.ok(
        markup.includes("home-poster-row"),
        "Home renders its poster row",
      );
    }
    assert.ok(
      !markup.includes("seo-content"),
      `${pathname} has no separate SEO fallback`,
    );
  }

  for (const language of ["en", "he"]) {
    const page = makeBootstrap("/cinemas/cinema-city-jerusalem");
    page.language = language;
    if (language === "he") page.pathname = "/he" + page.pathname;
    page.cinema.screenings.push({
      movie: comingSoonMovie,
      screening: {
        ...screening,
        tmdbId: comingSoonMovie.tmdbId,
        showtime: "23:58",
      },
    });
    page.cinema.screenings.reverse();
    const compact = compactFixture(page);
    assert.equal(
      await renderPublicApplication(compact),
      await renderPublicApplication(page),
    );
    compact.cinema.screenings[0].tmdbId = "404";
    await assert.rejects(
      renderPublicApplication(compact),
      /Invalid public page bootstrap/,
    );
    await assert.rejects(
      renderPublicApplication({ ...page, version: 3 }),
      /Invalid public page bootstrap/,
    );
  }

  const retainedBootstrap = makeBootstrap("/Ab1");
  retainedBootstrap.movieDetail.movie.noCurrentShowtimes = true;
  Object.assign(retainedBootstrap.movieDetail.movie, {
    hebrewTitle: "סרט בדיקה",
    year: 1975,
    originalRelease: "1975-09-21",
    trailerKey: "abcdefghijk",
    imdbVotes: 12345,
    imdbRating: 8,
    imdbId: "tt1234567",
  });
  const retainedMarkup = await renderPublicApplication(retainedBootstrap);
  assert.ok(!retainedMarkup.includes("details-day-picker-reserve"));
  assert.ok(retainedMarkup.includes("No current showtimes"));
  assert.ok(retainedMarkup.includes("SSR Test Movie"));
  assert.ok(!retainedMarkup.includes("סרט בדיקה"));
  assert.equal(retainedMarkup.match(/1975/g)?.length, 1);
  const retainedHe = await renderPublicApplication({
    ...retainedBootstrap,
    pathname: "/he/Ab1",
    language: "he",
  });
  assert.ok(
    retainedHe.includes("סרט בדיקה") &&
      retainedHe.includes("אין הקרנות כרגע בישראל"),
  );
  assert.ok(!retainedHe.includes("SSR Test Movie"));
  assert.ok(!retainedMarkup.includes("Choose showtime day"));
  assert.ok(
    retainedMarkup.includes("Original release") &&
      retainedMarkup.includes("details-trailer-launch"),
  );
  assert.ok(!retainedMarkup.includes("details-showtimes"));
  Object.assign(retainedBootstrap.movieDetail.movie, {
    imageSrc: "",
    imdbRating: null,
    lbRating: null,
    rtCriticRating: null,
    rtAudienceRating: null,
    tmdbRating: null,
    trailerKey: undefined,
  });
  const sparse = await renderPublicApplication(retainedBootstrap);
  assert.ok(!sparse.includes('src=""'));
  assert.ok(!sparse.includes("details-metrics-row"));

  const privateHomeMarkup = await renderPublicApplication(
    makeBootstrap("/"),
    12_000,
    {
      version: 1,
      accountKey: "0".repeat(64),
      preferences: {
        location: DEFAULT_LOCATION,
        ratingSources: [],
        siteColor: "#69b0e2",
        hideReReleases: true,
        notificationDelivery: "email",
        showtimePreferences: DEFAULT_SHOWTIME_PREFERENCES,
      },
      movieTreatments: [
        {
          tmdbId: movie.tmdbId,
          title: movie.title,
          releaseYear: null,
          treatment: "remove",
          hideBackdrop: false,
        },
      ],
    },
  );
  assert.ok(!privateHomeMarkup.includes('href="/Ab1"'));
  assert.ok(!privateHomeMarkup.includes(">Back in Theaters</h2>"));
  assert.ok(privateHomeMarkup.includes('href="/Cd2"'));

  const movieListingMarkup = await renderPublicApplication(
    makeBootstrap("/movies"),
  );
  assert.ok(movieListingMarkup.includes('href="/Ab1"'));
  const cinemaMarkup = await renderPublicApplication(
    makeBootstrap("/cinema00"),
  );
  assert.ok(cinemaMarkup.includes('href="/Ab1"'));

  const encodedMarkup = await renderPublicApplication(
    makeBootstrap("/share000"),
  );
  assert.ok(encodedMarkup.includes("SSR Test Movie"));

  const hebrewHomepageMarkup = await renderPublicApplication({
    ...makeBootstrap("/"),
    pathname: "/he",
    language: "he",
  });
  assert.ok(hebrewHomepageMarkup.includes("מוצגים כעת"));

  const englishAccountDisplay = {
    version: 1,
    accountKey: "0".repeat(64),
    preferences: {
      location: DEFAULT_LOCATION,
      language: "en",
      ratingSources: [],
      siteColor: "#69b0e2",
      hideReReleases: true,
      notificationDelivery: "email",
      showtimePreferences: DEFAULT_SHOWTIME_PREFERENCES,
    },
    movieTreatments: null,
  };
  const accountLanguageWinsMarkup = await renderPublicApplication(
    {
      ...makeBootstrap("/"),
      pathname: "/he",
      language: "he",
    },
    12_000,
    englishAccountDisplay,
  );
  assert.ok(accountLanguageWinsMarkup.includes("Now Playing"));
  assert.ok(!accountLanguageWinsMarkup.includes("מוצגים כעת"));

  console.log(
    "Built SSR output renders home, listings, showtimes, movie, encoded movie and cinema routes.",
  );
}
