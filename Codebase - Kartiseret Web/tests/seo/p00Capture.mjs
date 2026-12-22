import { getCinemaDayDate, shouldIncludeShowtime, getZonedDateTimeParts } from "@kartiseret/contracts/showtime-day";
import { CINEMA_IDENTITIES, findCinemaIdentityForScreening } from "@kartiseret/contracts/cinema-identities";
import { addCalendarDays } from "@kartiseret/contracts/showtime-links";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { join } from "node:path";

const start = "2026-12-31";
const day = (n) => addCalendarDays(start, n);
const venues = [
  "Cinema City Jerusalem",
  "Jerusalem Cinematheque",
  "Lev Cinema Tel Aviv",
  "Tel Aviv Cinematheque",
  "Planet Cinema Haifa",
  "Hot Cinema Haifa",
].map((name) => {
  const venue = CINEMA_IDENTITIES.find((v) => v.displayName === name);
  assert.ok(venue, name);
  return venue;
});

function publication(stage, base) {
  const changed = stage !== "A";
  const recycled = stage === "C";
  const film = (id, movieCode, title, extra = {}) => ({
    ...base,
    tmdbId: String(id),
    movieCode,
    title,
    releaseDate: start,
    trailerKey: undefined,
    imdbId: undefined,
    rtId: undefined,
    lbId: undefined,
    imageSrc: "https://images.example.test/" + id + ".jpg",
    backdropSrc: undefined,
    ...extra,
  });
  const x = film(101, "Ab1", "Winter's אור & Ice", {
    hebrewTitle: "אור וקרח",
    hebrewPosterSrc: "https://images.example.test/he.jpg",
  });
  const y = film(201, "Ab1", "New Owner");
  const next = film(102, "Cd2", "Tomorrow", { releaseDate: day(1) });
  const classic = film(103, "Ef3", "Revival", {
    year: 1984,
    releaseDate: "1984-04-01",
    imageSrc:
      "https://images.example.test/" + (changed ? "new" : "old") + ".jpg",
  });
  const special = film(104, "Gh4", "Program Only", {
    releaseDate: undefined,
    imageSrc: "",
  });
  const unknown = film(105, undefined, "Unresolved");
  const future = film(106, "Ij6", "Distant", { releaseDate: day(90) });
  const current = [
    classic,
    ...(changed ? [next] : [x]),
    ...(recycled ? [y] : []),
  ];
  const soon = changed ? [future] : [next, classic, future];
  const program = [special, unknown, classic];
  const owners = [
    ...current,
    ...soon,
    ...program,
    ...(stage === "B" ? [{ ...x, noCurrentShowtimes: true }] : []),
  ];
  const rows = [];
  function add(venue, movie, offset, time, options = {}) {
    const v = venues[venue];
    rows.push({
      tmdbId: movie.tmdbId,
      screeningCity: v.city,
      cinema: v.displayName.endsWith("Cinematheque")
        ? v.displayName
        : v.cinemaNameKeys[0],
      dateOfShowing: day((recycled ? 63 : 0) + offset),
      showtime: time,
      englishHref:
        "https://tickets.example.test/" +
        [venue, movie.tmdbId, offset, time].join("-"),
      hebrewHref: null,
      screeningTech: "2D",
      screeningType: "Regular",
      dubLanguage: null,
      ...options,
    });
  }
  if (!changed)
    for (let n = 0; n < 20; n++)
      add(
        0,
        x,
        0,
        String(12 + Math.floor(n / 2)) + ":" + (n % 2 ? "30" : "00"),
      );
  for (let n = 0; n < 7; n++)
    add(0, classic, n, changed && n === 0 ? "21:15" : "21:00");
  if (changed) add(0, next, 0, "14:00");
  if (recycled) add(0, y, 0, "15:00");
  for (const venue of [1, 3]) {
    add(venue, special, 0, "17:00", {
      hebrewHref: "https://tickets.example.test/he",
    });
    add(venue, special, 1, "18:00");
    add(venue, unknown, 0, "19:00");
  }
  add(2, classic, 0, "16:00", { englishHref: null });
  add(2, classic, 0, "19:30", {
    screeningTech: "3D",
    screeningType: "Accessible",
    dubLanguage: "Hebrew",
    cinema: changed ? "Lev Cinema Tel Aviv" : "Lev Cinema",
  });
  add(4, classic, 1, "20:00");
  for (const offset of [90, 179, 180]) add(4, future, offset, "16:30");
  return { current, soon, program, owners, rows };
}

export async function capture({
  mocks: m,
  sampleMovie,
  createTheater,
  createRequest,
  createResponse,
  seoHandler,
  setTime,
}) {
  const out = process.env.P00_CAPTURE;
  await mkdir(out, { recursive: true });
  const save = (name, data) =>
    writeFile(
      join(out, name),
      typeof data === "string" ? data : JSON.stringify(data, null, 2),
    );
  m.template = await readFile("dist/index.html", "utf8");
  const entry = "../../dist-ssr/entry-server.js";
  const { renderPublicApplication } = await import(entry);
  m.renderBuiltPublicApplication.mockImplementation(renderPublicApplication);
  const theaters = venues.map((v) => {
    const t = createTheater();
    return {
      ...t,
      city: { ...t.city, name: v.city },
      theaterName: v.displayName,
      chain: v.cinemaNameKeys[0],
      location: v.locationKeys[0],
    };
  });
  m.getPublicTheaterData.mockResolvedValue({
    theaters,
    cities: [...new Map(theaters.map((t) => [t.city.name, t.city])).values()],
  });
  const results = [];
  const midnight = ["00:00", "01:04", "01:05", "01:06"].map((t) =>
    getCinemaDayDate(new Date("2027-01-01T" + t + ":00+02:00")));
  const grace = [14, 15, 16].map((n) =>
    shouldIncludeShowtime(
      start,
      "14:00",
      new Date(start + "T14:" + n + ":00+02:00"),
    ));
  const dst = ["03-26T23:59", "03-27T00:00", "10-24T22:59", "10-24T23:00"].map((
    t,
  ) => getZonedDateTimeParts("Asia/Jerusalem", new Date("2026-" + t + ":00Z")));
  assert.deepEqual(midnight, [start, start, day(1), day(1)]);
  assert.deepEqual(grace, [true, true, false]);
  assert.deepEqual(
    dst.map((x) => x.hour),
    [1, 3, 1, 1],
  );
  await save("clock.json", { midnight, grace, dst });
  for (const [index, stage] of ["A", "B", "C"].entries()) {
    const now = stage === "C" ? day(63) : start;
    setTime(new Date(now + "T09:00:00Z"));
    const { current, soon, program, owners, rows } = publication(
      stage,
      sampleMovie,
    );
    const revision = String(700 + index);
    m.withPublicationSnapshot.mockImplementation((_, fn) => fn(revision));
    m.getMovieCatalog.mockImplementation((_, mode) => ({
      mode,
      movies: mode === "nowPlaying" ? current : soon,
      movieCodesStatus: "ready",
    }));
    m.getMovieByPermanentCode.mockImplementation((_, code) => {
      if (code === "Qr9")
        return {
          movie: {
            ...soon[0],
            movieCode: "Qr9",
            tmdbId: "909",
            title: "Undated Film",
            releaseDate: undefined,
          },
          isComingSoon: true,
        };
      const movie = owners.find((x) => x.movieCode === code);
      return movie
        ? {
            movie,
            isComingSoon: !current.includes(movie) && soon.includes(movie),
          }
        : null;
    });
    m.getMovieShowtimes.mockImplementation((_, id, from) =>
      rows.filter(
        (r) =>
          r.tmdbId === id &&
          r.dateOfShowing >= from &&
          r.dateOfShowing < addCalendarDays(from, 180),
      ));
    m.getShowtimeRange.mockImplementation((_, q) =>
      rows.filter(
        (r) =>
          r.screeningCity === q.city &&
          r.dateOfShowing >= q.startDate &&
          r.dateOfShowing <= q.endDate,
      ));
    m.getCinemathequeData.mockImplementation((_, q) => ({
      movies: program,
      movieCodesStatus: "ready",
      showtimes: rows.filter(
        (r) =>
          r.cinema.endsWith("Cinematheque") &&
          r.screeningCity === q.city &&
          r.dateOfShowing >= q.startDate,
      ),
    }));
    m.getCinemaPageData.mockImplementation((_, id) => {
      const v = venues.find((v) => v.id === id);
      if (!v) return null;
      return {
        id,
        displayName: v.displayName,
        city: v.city,
        address: "1 Cinema Street",
        mapUrl: "https://maps.example.test/venue",
        latitude: 31.78,
        longitude: 35.2,
        screenings: rows
          .filter(
            (r) =>
              v.city === r.screeningCity &&
              v.cinemaNameKeys.includes(r.cinema) &&
              r.dateOfShowing >= now,
          )
          .map((screening) => ({
            screening,
            movie: owners.find((x) => x.tmdbId === screening.tmdbId),
          })),
      };
    });
    m.findShowtimeEligibilityCandidates.mockResolvedValue(
      rows.map((r) => ({
        ...r,
        tmdbId: Number(r.tmdbId),
        isCinematheque: r.cinema.endsWith("Cinematheque"),
      })),
    );
    m.getProductionPublicDataRepository.mockReturnValue({
      findShowtimeEligibilityCandidates: m.findShowtimeEligibilityCandidates,
      listInactiveMovieCodes: async () => [],
      listActiveCinemathequeMovieCodes: async () => ["Gh4"],
    });
    assert.equal(
      rows.filter((r) => r.tmdbId === "101").length,
      stage === "A" ? 20 : 0,
    );
    assert.equal(
      owners.find((x) => x.movieCode === "Ab1").tmdbId,
      stage === "C" ? "201" : "101",
    );
    const tuples = rows.map((r, order) => {
      const venue = findCinemaIdentityForScreening(r.screeningCity, r.cinema);
      assert.ok(venue, r.cinema);
      return {
        order,
        venueId: venue.id,
        movieCode:
          owners.find((movie) => movie.tmdbId === r.tmdbId)?.movieCode ?? null,
        ...r,
      };
    });
    await save(stage + "-tuples.json", tuples);
    await save(stage + ".json", {
      now,
      revision,
      current,
      soon,
      program,
      owners,
      rows,
    });
    async function record(name, path, endpoint, query, status = 200) {
      const response = createResponse();
      await seoHandler(createRequest("/api/" + endpoint, query), response);
      assert.equal(
        response.statusCode,
        status,
        name + " " + response.body.slice(0, 90),
      );
      const file = stage + "-" + name + ".html";
      if (status === 200 && name.includes("-R") && !name.endsWith("R14")) {
        assert.ok(response.body.includes('data-ssr="true"'), file);
        const data = JSON.parse(
          response.body.match(
            /id="kartiseret-bootstrap"[^>]*>(.*?)<\/script>/s,
          )[1],
        );
        assert.equal(data.publicationRevision, revision);
        if (name.endsWith("R09"))
          assert.equal(
            data.movieDetail.movie.tmdbId,
            stage === "C" ? "201" : "101",
          );
        if (name.endsWith("R06e"))
          assert.equal(data.cinema.screenings.length, 0);
        if (name.endsWith("R06"))
          assert.ok(
            data.cinema.screenings.some(
              ({ screening: r }) => !r.englishHref && !r.hebrewHref,
            ),
          );
      }
      await save(file, response.body);
      results.push({
        file,
        path,
        status,
        headers: Object.fromEntries(response.headers),
      });
    }
    for (const lang of ["en", "he"]) {
      const he = lang === "he";
      for (const [id, path] of Object.entries({
        R01: "/",
        R02: "/movies",
        R03: "/soons",
        R04: "/showtimes",
        R05: "/showtimes/tel-aviv",
        R05j: "/showtimes/jerusalem",
        R05s: "/showtimes/haifa",
        R05e: "/showtimes/ashdod",
        R06: "/cinemas/lev-cinema-tel-aviv",
        R06e: "/cinemas/hot-cinema-haifa",
        R07: "/cinematheques",
        R08: "/cinemas/tel-aviv-cinematheque",
        R09: "/Ab1",
        R10: "/Cd2",
        R11: "/ZZ9",
        R08film: "/Gh4",
        P04classic: "/Ef3",
        P04future: "/Ij6",
        P04haifa: "/cinemas/planet-cinema-haifa",
        P04jerusalem: "/cinemas/cinema-city-jerusalem",
        P04program: "/cinemas/jerusalem-cinematheque",
        R10unknown: "/Qr9",
        R14: "/support",
      })) {
        const localized = he ? "/he" + (path === "/" ? "" : path) : path;
        const movie = /^\/[A-Za-z]{2}\d$/.test(path) && !he;
        await record(
          lang + "-" + id,
          localized,
          movie ? "movie" : he ? "localized-page" : "page",
          movie ? { routeCode: path.slice(1) } : { path: localized },
          id === "R11" ? 404 : 200,
        );
      }
    }
    const share = {
      code: "share000",
      destinationKey: "share:pinned",
      kind: "share",
      destinationId: "Ab1",
      payload: {
        movieCode: "Ab1",
        tmdbId: "101",
        city: "Jerusalem",
        date: start,
        filterMask: 1,
      },
    };
    m.publicRouteRecords.set(share.destinationKey, share);
    await record(
      "R12share",
      "/share000",
      "route-code",
      { code: share.code },
      stage === "C" ? 404 : 200,
    );
    await record("R12", "/index.html", "page", { path: "/index.html" }, 308);
    await record("R13", "/robots.txt", "robots", {});
    await record("R13s", "/sitemap.xml", "sitemap", {});
    await record(
      "R14old",
      "/c/retired",
      "not-found",
      { path: "/c/retired" },
      404,
    );
    m.getShowtimeRange.mockRejectedValueOnce(new Error("range timeout"));
    await record("F09range", "/showtimes", "page", { path: "/showtimes" }, 503);
    m.getMovieCatalog.mockResolvedValueOnce({
      mode: "nowPlaying",
      movies: current,
      movieCodesStatus: "partial",
    });
    await record("F09codes", "/showtimes", "page", { path: "/showtimes" }, 503);
    m.getMovieByPermanentCode.mockRejectedValueOnce(
      new Error("fixture timeout"),
    );
    await record("F09", "/Ab1", "movie", { routeCode: "Ab1" }, 503);
    assert.equal(results.at(-1).headers["cache-control"], "no-store");
  }
  await save("responses.json", results);
}
