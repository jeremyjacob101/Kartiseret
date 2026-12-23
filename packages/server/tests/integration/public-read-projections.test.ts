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
