import { sql } from "drizzle-orm";
import type { TicketLinkClickRequest } from "@kartiseret/contracts/public-data";
import { addCalendarDays } from "@kartiseret/contracts/showtime-links";
import { isPostMidnightCarryoverShowtime } from "@kartiseret/contracts/showtime-day";
import type { ApplicationDatabase } from "../db/client.js";
import { ticketLinkClicks } from "../db/schema.js";

export interface TicketLinkClickWriter {
  recordClick(click: TicketLinkClickRequest): Promise<void>;
}

export class DrizzleTicketLinkClickWriter implements TicketLinkClickWriter {
  constructor(private readonly db: ApplicationDatabase) {}

  async recordClick(click: TicketLinkClickRequest): Promise<void> {
    const screeningDate = isPostMidnightCarryoverShowtime(click.screeningTime)
      ? addCalendarDays(click.screeningDate, 1)
      : click.screeningDate;
    if (!screeningDate) {
      throw new Error("The screening date could not be normalized.");
    }

    const [hour, minute] = click.screeningTime.split(":");
    await this.db.execute(sql`
      insert into ${ticketLinkClicks} (
        ${sql.identifier("tmdb_id")},
        ${sql.identifier("title")},
        ${sql.identifier("city")},
        ${sql.identifier("cinema")},
        ${sql.identifier("screening_date")},
        ${sql.identifier("screening_time")},
        ${sql.identifier("screening_tech")},
        ${sql.identifier("screening_type")},
        ${sql.identifier("dub_language")}
      ) values (
        ${click.tmdbId ? BigInt(click.tmdbId) : null},
        ${click.title},
        ${click.city},
        ${click.cinema},
        ${screeningDate},
        ${`${hour!.padStart(2, "0")}:${minute}`},
        ${click.screeningTech || null},
        ${click.screeningType || null},
        ${click.dubLanguage || null}
      )
    `);
  }
}
