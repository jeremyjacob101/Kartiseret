import request from "supertest";
import { ticketSummaryRequestSchema } from "@kartiseret/contracts/ticket-summary";
import { getTicketSummary } from "../../src/public-data/ticket-summary.js";
import type { PublicDataRepository } from "../../src/public-data/repository.js";
import { createApp } from "../../src/app.js";
import { afterAll, describe, expect, it, vi } from "vitest";
import { getCinemaIdentityById } from "@kartiseret/contracts/cinema-identities";
import { DrizzleCatalogRepository } from "../../src/catalog/drizzle-repository.js";
import { createDatabase } from "../../src/db/client.js";
import {
  getCinemaPageData,
  getCinemathequeData,
  getMovieCatalog,
  getPublicTheaterData,
  getShowtimeRange,
} from "../../src/public-data/service.js";

const adminUrl = process.env.TEST_DATABASE_URL;
const runtimeUrl = process.env.DATABASE_URL;
function disposable(value: string) {
  const url = new URL(value);
  return (
    url.protocol === "postgresql:" &&
    ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) &&
    url.pathname === "/kartiseret_test" &&
    !url.search &&
    !!url.port
  );
}
if (
  !adminUrl ||
  !runtimeUrl ||
  !disposable(adminUrl) ||
  !disposable(runtimeUrl) ||
  new URL(adminUrl).host !== new URL(runtimeUrl).host
)
  throw new Error(
    "Projection tests require one disposable local kartiseret_test.",
  );

const admin = createDatabase(adminUrl);
const runtime = createDatabase(runtimeUrl);
const repository = new DrizzleCatalogRepository(runtime.db);
afterAll(async () => {
  await Promise.all([admin.close(), runtime.close()]);
});

describe("projected public reads", () => {
  it("matches the original join order, nulls, duplicates, aliases and both languages beyond 1,000 sessions", async () => {
    const city = "P06 program";
    const range = {
      city,
      startDate: "2034-02-10",
      endDate: "2034-02-12",
      cinemaNames: ["Film Club"],
    };
    try {
      await admin.pool.query(`
      insert into "finalThequeMovies" (tmdb_id,english_title,hebrew_title,"imdbVotes",solo_update) values
        (206000001,'Old title','כותרת',9007199254740993,false),
        (206000002,'Second title',null,null,false),
        (206000003,'Pending',null,null,true);
      insert into "finalTheques" (id,tmdb_id,english_title,screening_city,cinema,date_of_showing,showtime,english_href,hebrew_href,screening_type,screening_tech,dub_language,run_id)
      select md5('p06 fixture '||i)::uuid,206000001+i%2,'Test','P06 program',
      case when i%5=0 then '  Film   Club  ' else 'Film Club' end,date '2034-02-10'+i%3,
      case when i%4=0 then time '00:25:22.123456' else time '20:30' end,
      case when i%7>0 then 'https://tickets.invalid/en/'||i%30 end,
      case when i%6>0 then 'https://tickets.invalid/he/'||i%30 end,
      case when i%3=0 then 'VIP' end,case when i%4=0 then '3D' end,case when i%5=0 then 'Hebrew' end,20601
      from generate_series(1,1003) i;
      insert into "finalTheques" (tmdb_id,english_title,screening_city,cinema,date_of_showing,showtime,run_id)
      values (206000001,'Other','P06 program','Elsewhere','2034-02-10','21:00',20601),
             (206000001,'Past','P06 program','Film Club','2034-02-09','21:00',20601),
             (206000001,'Outside','P06 program','Film Club','2034-02-13','21:00',20601),
             (206000003,'Pending','P06 program','Film Club','2034-02-10','21:00',20601),
             (206000004,'Unmatched','P06 program','Film Club','2034-02-10','21:00',20601),
             (null,'Other program','P06 program','Film Club','2034-02-10','21:00',20601)`);
      const expected = (
        await admin.pool.query(
          `select t.tmdb_id as "tmdbId", t.screening_city as "screeningCity",
        t.date_of_showing::text as "dateOfShowing", t.cinema, t.showtime::text as showtime,
        t.english_href as "englishHref", t.hebrew_href as "hebrewHref", t.screening_tech as "screeningTech",
        t.screening_type as "screeningType", t.dub_language as "dubLanguage"
        from "finalTheques" t join "finalThequeMovies" m using (tmdb_id)
        where t.screening_city=$1 and t.date_of_showing between $2 and $3 and not m.solo_update
        and t.cinema in ('Film Club','  Film   Club  ')
        order by t.date_of_showing,t.tmdb_id,t.cinema,t.showtime,t.screening_tech,t.screening_type,t.dub_language,t.id`,
          [city, range.startDate, range.endDate],
        )
      ).rows;
      expect(expected).toHaveLength(1003);
      await repository.readSnapshot(async () => {
        const rows = await repository.findCinemathequeRows(range);
        expect(rows.map((row) => row.showtime)).toEqual(expected);
        expect(new Set(rows.map((row) => row.movie)).size).toBe(2);
        expect(
          rows.find((row) => row.movie.tmdbId === 206000001)?.movie.imdbVotes,
        ).toBe("9007199254740993");
        expect(await repository.findCinemathequeShowtimeRows(range)).toEqual(
          expected,
        );
        const one = { ...range, tmdbId: "206000002" };
        expect(await repository.findCinemathequeShowtimeRows(one)).toEqual(
          expected.filter((row) => row.tmdbId === 206000002),
        );
        const program = await getCinemathequeData(repository, range);
        expect(program.movies).toHaveLength(2);
        expect(program.showtimes).toHaveLength(expected.length);
        const schedule = await getShowtimeRange(repository, range);
        expect(schedule).toEqual([
          ...new Map(
            program.showtimes.map((row) => [JSON.stringify(row), row]),
          ).values(),
        ]);
      });
    } finally {
      await admin.pool
        .query(`delete from "finalTheques" where screening_city='P06 program' and run_id=20601;
      delete from "finalThequeMovies" where tmdb_id between 206000001 and 206000003`);
    }
  });

  it("keeps sessions, codes and both catalogs on one revision when a writer commits between reads", async () => {
    const venue = getCinemaIdentityById("smBcm2HtRvQA")!;
    const instant = new Date("2034-03-01T10:00:00Z");
    const page = () => getCinemaPageData(repository, venue.id, instant);
    const location = "\u00a0" + venue.locationKeys[0] + "\t";
    try {
      await admin.pool.query(
        `insert into theaters (city_name,chain,location,address,theater_name,latitude,longitude)
      values ('Jerusalem','Cinema',$1,'Fixture Street','Jerusalem Cinematheque',31.7,35.2)`,
        [location],
      );
      await admin.pool.query(`
      insert into "movieCodes" (tmdb_id,movie_code) values (206000012,'p6B'),(206000013,'p6C');
      insert into "finalMovies" (tmdb_id,english_title) values (206000011,'Version A');
      insert into "finalSoons" (tmdb_id,english_title,hebrew_title,release_date) values
        (206000011,'Also upcoming','גם','2034-04-01'),(206000012,'Beyond day 30','בקרוב','2034-05-01');
      insert into "finalShowtimes" (tmdb_id,screening_city,cinema,date_of_showing,showtime,english_href,run_id)
      values (206000011,'Jerusalem','Jerusalem Cinematheque','2034-03-30','20:00','https://tickets.invalid/old',20602),
             (206000012,'Jerusalem','Jerusalem Cinematheque','2034-03-31','21:00',null,20602);
      insert into "finalThequeMovies"(tmdb_id,english_title) values (206000013,'Program only');
      insert into "finalTheques"(tmdb_id,english_title,screening_city,cinema,date_of_showing,showtime,run_id)
      values (206000013,'Program only','Jerusalem','Jerusalem Cinematheque','2034-03-02','20:15',20602)`);
      const control = await repository.readSnapshot(async () =>
        getCinemaPageData(repository, venue.id, instant, {
          nowPlaying: await getMovieCatalog(repository, "nowPlaying"),
          comingSoon: await getMovieCatalog(repository, "comingSoon"),
          theaterCatalog: await getPublicTheaterData(repository),
        }),
      );
      expect(control?.screenings.map((s) => s.movie.title)).toEqual([
        "Program only",
        "Version A",
      ]);
      expect(control?.futureFilms).toMatchObject([
        { tmdbId: "206000012", movieCode: "p6B", title: "Beyond day 30" },
      ]);
      expect(control?.screenings[1]?.movie.movieCode).toBeUndefined();
      const lookup = repository.findNowPlayingMoviesByIds.bind(repository);
      const spy = vi
        .spyOn(repository, "findNowPlayingMoviesByIds")
        .mockImplementationOnce(async (ids) => {
          await admin.pool.query(`
          update "finalMovies" set english_title='Version B' where tmdb_id=206000011;
          update "finalShowtimes" set english_href='https://tickets.invalid/new' where tmdb_id=206000011;
          update "finalSoons" set english_title='New release' where tmdb_id=206000012;
          insert into "movieCodes" (tmdb_id,movie_code) values (206000011,'p6D')`);
          return lookup(ids);
        });
      const before = await repository.readSnapshot(async (revision) => ({
        revision,
        result: await page(),
      }));
      expect(spy).toHaveBeenCalledTimes(1);
      expect(before.result).toEqual(control);
      await expect(
        repository.readSnapshot(page, before.revision),
      ).rejects.toMatchObject({ status: 409, code: "publication_changed" });
      const after = await repository.readSnapshot(page);
      expect(after?.screenings[1]).toMatchObject({
        movie: { title: "Version B", movieCode: "p6D" },
        screening: { englishHref: "https://tickets.invalid/new" },
      });
      expect(after?.futureFilms?.[0]?.title).toBe("New release");
    } finally {
      await admin.pool.query(`delete from theaters where location=$1`, [
        location,
      ]);
      await admin.pool
        .query(`delete from "finalShowtimes" where tmdb_id between 206000011 and 206000013;
        delete from "finalTheques" where tmdb_id=206000013;
        delete from "finalThequeMovies" where tmdb_id=206000013;
        delete from "finalMovies" where tmdb_id=206000011;
        delete from "finalSoons" where tmdb_id between 206000011 and 206000012;
        delete from retained_movie_pages where tmdb_id between 206000011 and 206000013;
        delete from "movieCodes" where tmdb_id between 206000011 and 206000013;
        delete from movie_code_assignments where tmdb_id between 206000011 and 206000013`);
    }
  });
});

describe("ticket summaries on the published snapshot", () => {
  it("keeps the v1 selection intact, validates exceptions and survives a concurrent commit", async () => {
    const app = createApp({
      catalogRepository: repository,
      publicDataRepository: repository,
    });
    const tmdbId = "206000050",
      fromDate = "2036-03-01",
      city = "Jerusalem";
    const alert = {
      cities: [city, "Haifa"],
      notificationMode: "first_per_city",
      filters: { screenFormat: ["3D"] },
    };
    const path = "/api/v2/ticket-availability";
    const ios = { client: "ios", tmdbId, fromDate, alert };
    const android = {
      ...ios,
      client: "android",
      selection: { city, date: fromDate, filters: {} },
    };
    const legacy = () =>
      request(app)
        .get("/api/v1/ticket-availability")
        .query({ tmdbId, fromDate });
    try {
      await admin.pool
        .query(`insert into "finalShowtimes"(tmdb_id,cinema,screening_city,date_of_showing,showtime,english_href,hebrew_href,screening_tech,run_id)
      values
      (206000050,'Missing','Jerusalem','2036-03-01','15:00',null,null,'2D',20605),
      (206000050,'Invalid','Jerusalem','2036-03-01','15:30','https://%zz/foo','file:///private','2D',20605),
      (206000050,'Rejected','Jerusalem','2036-03-01','16:00','https://tickets.example/en',null,'3D',20605),
      (206000050,'Accepted',' Jerusalem ','2036-03-01','17:30','https://tickets.example/en','https://tickets.example/he','2D',20605),
      (206000050,'Distant','Haifa','2037-09-01','18:00',null,'https://he.example/link','2D',20605),
      (206000050,'Distant','Tel Aviv','2037-10-01','18:00','https://other-site.example/abc',null,'2D',20605)`);
      const original = await legacy().expect(200);
      const revision = original.headers["x-kartiseret-publication"];
      expect(original.body.data.showtimes).toHaveLength(4);
      const post = (body: object) =>
        request(app)
          .post(path)
          .set("X-Kartiseret-Publication", revision)
          .send(body);
      const first = await post(ios).expect(200);
      expect(first.body.data).toMatchObject({
        covered: true,
        first: { city, date: fromDate, showtime: "17:30" },
        showtimes: [],
      });
      expect(first.text).not.toContain("https:");
      const before = await post(android).expect(200);
      expect(before.body.data.showtimes).toEqual(
        original.body.data.showtimes.slice(0, 2),
      );
      const read = repository.ticketCandidates.bind(repository);
      const spy = vi
        .spyOn(repository, "ticketCandidates")
        .mockImplementationOnce(async (...args) => {
          await admin.pool.query(
            `update "finalShowtimes" set english_href=null,hebrew_href=null where tmdb_id=206000050 and run_id=20605 and cinema='Accepted'`,
          );
          return read(...args);
        });
      const held = await post(android).expect(200);
      expect(spy).toHaveBeenCalledTimes(1);
      expect(held.headers["x-kartiseret-publication"]).toBe(revision);
      expect(held.body).toEqual(before.body);
      const stale = await post(android).expect(409);
      expect(stale.body.error.code).toBe("publication_changed");
      const fresh = await request(app).post(path).send(android).expect(200);
      expect(fresh.headers["x-kartiseret-publication"]).not.toBe(revision);
      expect(fresh.body.data).toMatchObject({ covered: false, first: null });
      expect(fresh.body.data.showtimes).toHaveLength(1);
      expect((await legacy()).body.data.showtimes).toHaveLength(3);
    } finally {
      await admin.pool.query(
        `delete from "finalShowtimes" where tmdb_id=206000050 and run_id=20605`,
      );
    }
  });
});

it("pages alert bookings by revision after filtering, with carryover last and no duplicate or dropped ties", async () => {
  const app = createApp({
    catalogRepository: repository,
    publicDataRepository: repository,
  });
  const path = "/api/v2/ticket-availability/matches";
  const body = {
    tmdbId: "206000051",
    fromDate: "2036-05-02",
    alert: {
      cities: ["Jerusalem"],
      notificationMode: "first_any_city",
      filters: { screenFormat: ["3D"] },
    },
    offset: 0,
  };
  try {
    await admin.pool
      .query(`insert into "finalShowtimes"(tmdb_id,cinema,screening_city,date_of_showing,showtime,english_href,hebrew_href,screening_tech,run_id)
    select 206000051,'Theater','Jerusalem','2036-05-02',case when n<120 then time '11:11' when n=222 then time '00:15' else time '20:00' end,
    case when n%2=0 then 'https://tickets.example/'||n end,case when n%2=1 then 'https://tickets.example/'||n end,
    case when n<120 then '3D' else '2D' end,20605 from generate_series(1,222) n`);
    const legacy = await request(app)
      .get("/api/v1/ticket-availability")
      .query({ tmdbId: body.tmdbId, fromDate: body.fromDate })
      .expect(200);
    const revision = legacy.headers["x-kartiseret-publication"];
    const expected = legacy.body.data.showtimes.filter(
      (r: { screeningTech: string }) => r.screeningTech === "2D",
    );
    expected.push(expected.shift());
    const post = (offset: number) =>
      request(app)
        .post(path)
        .set("X-Kartiseret-Publication", revision)
        .send({ ...body, offset });
    const a = await post(0)
      .expect(200)
      .expect("Cache-Control", "private, no-store");
    const b = await post(a.body.data.nextOffset).expect(200);
    const c = await post(b.body.data.nextOffset).expect(200);
    expect([a, b, c].map((r) => r.body.data.showtimes.length)).toEqual([
      50, 50, 3,
    ]);
    expect(c.body.data.nextOffset).toBeNull();
    expect([a, b, c].flatMap((r) => r.body.data.showtimes)).toEqual(expected);
    const compact = (offset: number) =>
      request(app)
        .post("/api/v2/ticket-availability/discover")
        .set("X-Kartiseret-Publication", revision)
        .send({ ...body, kind: "matches", offset });
    const start = (await compact(0).expect(200)).body.data;
    const more = (await compact(start.nextOffset).expect(200)).body.data;
    expect([start.count, more.count, more.nextOffset]).toEqual([50, 53, null]);
    const fields = [
      "screeningCity",
      "dateOfShowing",
      "cinema",
      "showtime",
      "englishHref",
      "hebrewHref",
      "screeningTech",
      "screeningType",
      "dubLanguage",
    ];
    const decoded = [start, more].flatMap((page) =>
      Array.from({ length: page.count }, (_, i) =>
        Object.fromEntries(
          fields.map((f, j) => {
            const column = page.columns[j];
            return [f, column[column.length === 1 ? 0 : i]];
          }),
        ),
      ),
    );
    expect(decoded).toEqual(expected);
    await request(app)
      .post(path)
      .send({ ...body, offset: a.body.data.nextOffset })
      .expect(400);
    await admin.pool.query(
      `update "finalShowtimes" set screening_tech='3D' where tmdb_id=206000051`,
    );
    await post(a.body.data.nextOffset).expect(409);
    await compact(start.nextOffset).expect(409);
    await request(app)
      .post("/api/v2/ticket-availability/discover")
      .set("X-Kartiseret-Publication", revision)
      .send({
        tmdbId: body.tmdbId,
        fromDate: body.fromDate,
        kind: "bookings",
        offset: 250,
        batch: 250,
        cities: body.alert.cities,
      })
      .expect(409);
    const fresh = await request(app).post(path).send(body).expect(200);
    expect(fresh.body.data).toEqual({
      version: 2,
      showtimes: [],
      nextOffset: null,
    });
  } finally {
    await admin.pool.query(
      `delete from "finalShowtimes" where tmdb_id=206000051 and run_id=20605`,
    );
  }
});

it("compacts only equivalent future candidates and matches raw v1 on both sides of the cutoff", async () => {
  const id = "206000052";
  const day = "2036-05-02";
  const raw = {
    findMovieShowtimeRows: repository.findMovieShowtimeRows.bind(repository),
  } as PublicDataRepository;
  try {
    await admin.pool.query(
      `insert into "finalShowtimes" (tmdb_id,cinema,screening_city,date_of_showing,showtime,english_href,hebrew_href,screening_tech,screening_type,dub_language,run_id)
      select 206000052,'Cinema City',city,$1::date + delta,clock::time,
        case when n=1 then 'https://%zz/' else 'https://tickets.example/en/'||n end,
        case when n=2 then 'https://tickets.example/he' end,
        case when n=7 then '3D' else '2D' end,case when n=8 then 'VIP' else 'Regular' end,
        case when n=9 then 'Hebrew' else 'Original' end,20605
      from unnest(array['Jerusalem','Haifa']) city
      cross join generate_series(0,2) delta
      cross join unnest(array['09:00','10:00','11:00','11:00','00:30','01:04','12:00','13:00','14:00','01:05','20:00']) with ordinality as moments(clock,n)`,
      [day],
    );
    await repository.readSnapshot(async () => {
      const candidates = await repository.ticketCandidates(id, day, {
        city: "Jerusalem",
        date: "2036-05-04",
        today: day,
      });
      const count = (date: string, city: string) =>
        candidates.filter(
          (x) => x.dateOfShowing === date && x.screeningCity === city,
        );
      expect(count(day, "Haifa")).toHaveLength(11);
      expect(count("2036-05-04", "Jerusalem")).toHaveLength(11);
      // One rejected URL pair, one regular clock per band, three distinct filter signatures.
      expect(count("2036-05-04", "Haifa")).toHaveLength(6);
      for (const client of ["android", "ios"]) {
        for (const clock of [
          "2036-05-02T08:00:00Z",
          "2036-05-02T21:40:00Z",
          "2036-05-02T22:05:00Z",
        ]) {
          const input = ticketSummaryRequestSchema.parse({
            tmdbId: id,
            client,
            fromDate: day,
            alert: {
              cities: ["Jerusalem", "Haifa"],
              notificationMode: "first_per_city",
              filters: {
                screenFormat: ["3D"],
                showType: ["VIP"],
                dubLanguage: ["Hebrew"],
              },
            },
            ...(client === "android"
              ? {
                  selection: {
                    city: "Jerusalem",
                    date: "2036-05-04",
                    filters: {},
                  },
                }
              : {}),
          });
          const instant = new Date(clock);
          const expected = await getTicketSummary(raw, input, instant);
          expect(expected.covered).toBe(true);
          if (client === "android") expect(expected.showtimes).toHaveLength(10);
          expect(await getTicketSummary(repository, input, instant)).toEqual(
            expected,
          );
        }
      }
    });
  } finally {
    await admin.pool.query(
      `delete from "finalShowtimes" where tmdb_id=206000052 and run_id=20605`,
    );
  }
});

it("scopes status, keeps schedule-only alternatives and recovers exact commercial aliases without duplicating local bookings", async () => {
  const app = createApp({
    catalogRepository: repository,
    publicDataRepository: repository,
  });
  const path = "/api/v2/ticket-availability/discover",
    tmdbId = "206000053",
    fromDate = "2037-04-01";
  const alert = {
    cities: ["Jerusalem", "Haifa"],
    notificationMode: "first_per_city",
    filters: { screenFormat: ["3D"] },
  };
  const day = { city: "Jerusalem", date: fromDate };
  try {
    await admin.pool
      .query(`insert into "finalShowtimes"(tmdb_id,cinema,screening_city,date_of_showing,showtime,english_href,hebrew_href,screening_tech,run_id)
 values
 (206000053,'Cinema City','Jerusalem','2037-04-01','14:00','https://example.org/a',null,'3D',20606),
 (206000053,'Cinema City','Jerusalem','2037-04-01','14:00','https://example.org/b',null,'3D',20606),
 (206000053,'Yes Planet','Jerusalem','2037-04-01','15:00',null,'https://tickets.example/he','2D',20606),
 (206000053,'Cinema City',' Jerusalem ','2037-04-01','16:00','https://example.org/x',null,'2D',20606),
 (206000053,'Cinema City','Jerusalem','2037-04-02','00:15','bad',null,'2D',20606),
 (206000053,'Cinema City','Jerusalem','2037-04-04','12:00','https://example.org/d',null,'2D',20606),
 (206000053,'Cinema City','Haifa','2037-04-01','00:15','https://example.org/he',null,'2D',20606),
 (206000053,'Cinema City','Haifa','2037-04-01','23:15','https://example.org/e',null,'2D',20606),
 (206000053,'Cinema City','Haifa','2037-04-02','12:00','https://example.org/f',null,'2D',20606),
 (206000053,'Cinema City','Afula','2038-04-02','12:00','https://example.org/g',null,'2D',20606)`);
    await admin.pool.query(
      `insert into "finalThequeMovies"(tmdb_id,english_title,solo_update) values(206000053,'Weekend',false)`,
    );
    await admin.pool.query(
      `insert into "finalTheques"(tmdb_id,cinema,screening_city,date_of_showing,showtime,run_id,english_title) values (206000053,'Lev','Tel Aviv','2037-04-01','18:00',20606,'Weekend')`,
    );
    const v1 = await request(app)
      .get("/api/v1/ticket-availability")
      .query({ tmdbId, fromDate })
      .expect(200);
    const rev = v1.headers["x-kartiseret-publication"];
    const post = (args: object) =>
      request(app)
        .post(path)
        .set("X-Kartiseret-Publication", rev)
        .send({ tmdbId, fromDate, ...args })
        .expect("cache-control", "private, no-store");
    for (const client of ["android", "web"]) {
      const result = await post({ kind: "status", client, alert }).expect(200);
      expect(result.body.data.targets).toEqual([
        { ...day, showtime: "15:00" },
        { city: "Haifa", date: fromDate, showtime: "23:15" },
      ]);
      expect(result.text).not.toContain("https:");
      expect(
        (
          await post({
            kind: "status",
            client,
            alert: { ...alert, cities: ["Afula"] },
          }).expect(200)
        ).body.data.targets[0].date,
      ).toBe("2038-04-02");
    }
    const opts = {
      kind: "alternatives",
      ...day,
      filters: {},
      excludedCinemaIds: [],
    };
    const ios = await post({ ...opts, client: "ios" }).expect(200);
    expect(ios.body.data.alternatives).toContainEqual({
      city: "Tel Aviv",
      date: fromDate,
    });
    expect(ios.body.data.alternatives).toContainEqual({
      city: "Jerusalem",
      date: "2037-04-02",
    });
    const android = await post({ ...opts, client: "android" }).expect(200);
    expect(android.body.data.alternatives).toEqual([
      { city: "Haifa", date: fromDate },
      { city: "Jerusalem", date: "2037-04-04" },
    ]);
    const moved = await post({
      ...opts,
      client: "android",
      date: "2037-04-02",
    }).expect(200);
    expect(moved.body.data.alternatives[0]).toEqual({
      city: "Haifa",
      date: "2037-04-02",
    });
    const window = await post({
      kind: "window",
      city: "Tel Aviv",
      fromDate: "2037-03-01",
    }).expect(200);
    expect(window.body.data.showtimes).toMatchObject([
      { dateOfShowing: fromDate, screeningCity: "Tel Aviv" },
    ]);
    expect(window.body.data.through).toBe("2037-04-07");
    const absent = await post({ kind: "window", city: "Afula" }).expect(200);
    expect(absent.body.data.showtimes).toEqual([]);
    const normal = await post({ kind: "schedule", ...day }).expect(200);
    expect(normal.body.data.showtimes).toHaveLength(3);
    expect(normal.body.data.supplement).toHaveLength(2);
    const populated = await post({
      kind: "schedule",
      ...day,
      ifEmpty: {},
    }).expect(200);
    expect(populated.body).toEqual(normal.body);
    const programme = await post({
      kind: "schedule",
      ...day,
      city: "Tel Aviv",
      ifEmpty: {},
    }).expect(200);
    expect(programme.body.data.showtimes).toHaveLength(1);
    expect(programme.body.data).not.toHaveProperty("alternatives");
    const requestDay = { ...day, city: "Afula" };
    const inline = await post({
      ...requestDay,
      kind: "schedule",
      ifEmpty: {},
    }).expect(200);
    const standalone = await post({
      ...opts,
      ...requestDay,
      client: "android",
    }).expect(200);
    expect(inline.headers["x-kartiseret-publication"]).toBe(rev);
    expect(inline.body.data).toEqual({
      showtimes: [],
      supplement: [],
      ...standalone.body.data,
    });
    const filtered = await post({
      ...day,
      kind: "schedule",
      ifEmpty: { filters: { screenFormat: ["2D", "3D"] } },
    }).expect(200);
    expect(filtered.body.data).toEqual({
      ...normal.body.data,
      alternatives: [],
    });
    const recovered = await post({
      kind: "schedule",
      ...day,
      commercialOnly: true,
    }).expect(200);
    expect(recovered.body.data.supplement).toEqual(
      v1.body.data.showtimes.filter(
        (x: { screeningCity: string; dateOfShowing: string }) =>
          x.screeningCity === "Jerusalem" && x.dateOfShowing === fromDate,
      ),
    );
    const packed = await post({ kind: "matches", alert, offset: 0 }).expect(
      200,
    );
    expect(packed.body.data.count).toBe(6);
    await request(app)
      .post(path)
      .send({ tmdbId, fromDate, kind: "matches", alert, offset: 1 })
      .expect(400);
    await post({ ...opts, client: "ios", account: "secret" }).expect(400);
    await request(app)
      .post(path)
      .set("X-Kartiseret-Publication", "999999")
      .send({ tmdbId, fromDate, ...opts, client: "ios" })
      .expect(409);

    // Force a commit after the empty schedule is read, before its alternatives.
    const lookup = repository.discoveryRows.bind(repository);
    const concurrent = vi
      .spyOn(repository, "discoveryRows")
      .mockImplementationOnce(async (...args) => {
        await admin.pool
          .query(`update "finalShowtimes" set english_href=null,hebrew_href=null
        where tmdb_id=206000053 and run_id=20606 and screening_city='Haifa'`);
        return lookup(...args);
      });
    try {
      const query = { ...requestDay, kind: "schedule", ifEmpty: {} };
      const held = await post(query).expect(200);
      expect(concurrent).toHaveBeenCalledTimes(1);
      expect(held.body).toEqual(inline.body);
      expect(held.headers["x-kartiseret-publication"]).toEqual(rev);
      await post(query).expect(409);
      const fresh = await request(app)
        .post(path)
        .send({ tmdbId, fromDate, ...query })
        .expect(200);
      expect(fresh.headers["x-kartiseret-publication"]).not.toBe(rev);
      expect(held.body.data.alternatives).toContainEqual({
        city: "Haifa",
        date: fromDate,
      });
      expect(fresh.body.data.alternatives).not.toContainEqual({
        city: "Haifa",
        date: fromDate,
      });
    } finally {
      concurrent.mockRestore();
    }
  } finally {
    await admin.pool.query(
      `delete from "finalShowtimes" where run_id=20606 and tmdb_id=206000053; delete from "finalTheques" where run_id=20606 and tmdb_id=206000053;delete from "finalThequeMovies" where tmdb_id=206000053`,
    );
  }
});
