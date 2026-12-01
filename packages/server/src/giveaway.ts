import { isIP } from "node:net";
import { Router, type Request } from "express";
import { ipKeyGenerator, rateLimit, type Store } from "express-rate-limit";
import type { Pool } from "pg";
import { z } from "zod";

const signup = z.object({
  email: z.string().trim().toLowerCase().max(254).email(),
  website: z.string().max(200).optional(),
});
const slug = "launch";
const statusSql = `CASE
  WHEN completed THEN 'completed'
  WHEN closed OR clock_timestamp() >= ends_at THEN 'closed'
  WHEN clock_timestamp() < starts_at THEN 'upcoming'
  ELSE 'active'
END`;

function clientKey(request: Request) {
  const ip = process.env.VERCEL
    ? request.get("x-real-ip")
    : request.socket.remoteAddress;
  return ip && isIP(ip) ? ipKeyGenerator(ip, 64) : "unavailable";
}

const rateLimitOptions = {
  windowMs: 60_000,
  standardHeaders: "draft-6",
  legacyHeaders: false,
  validate: { xForwardedForHeader: false },
} as const;

export function createGiveawayRouter(
  pool: Pool,
  stores: { status: Store; entries: Store },
) {
  const router = Router();
  router.use((_request, response, next) => {
    response.setHeader("Cache-Control", "no-store");
    next();
  });
  router.get(
    "/",
    rateLimit({
      ...rateLimitOptions,
      limit: 120,
      store: stores.status,
      keyGenerator: (request) => `giveaway-status:${clientKey(request)}`,
    }),
    async (_request, response) => {
      const { rows } = await pool.query(
        `SELECT ${statusSql} AS status, ends_at AS "endsAt",
         announcement_enabled AS "announcementEnabled",
         statement_timestamp() AS "serverNow"
       FROM app_auth.giveaways WHERE slug = $1`,
        [slug],
      );
      response.json(
        rows[0] ?? {
          status: "upcoming",
          endsAt: null,
          announcementEnabled: false,
          serverNow: new Date().toISOString(),
        },
      );
    },
  );
  router.post(
    "/entries",
    rateLimit({
      ...rateLimitOptions,
      limit: 10,
      store: stores.entries,
      keyGenerator: (request) => `giveaway:${clientKey(request)}`,
    }),
    async (request, response) => {
      const parsed = signup.safeParse(request.body);
      if (!parsed.success) {
        response.status(400).json({ status: "invalid" });
        return;
      }
      if (parsed.data.website) {
        response.json({ status: "accepted" });
        return;
      }
      const { rows } = await pool.query<{ status: string }>(
        `WITH locked AS MATERIALIZED (
         SELECT * FROM app_auth.giveaways WHERE slug = $1 FOR SHARE
       ), campaign AS MATERIALIZED (
         SELECT slug, ${statusSql} AS status FROM locked
       ), entry AS (
         INSERT INTO app_auth.giveaway_entries (giveaway_slug, email)
         SELECT slug, $2 FROM campaign WHERE status = 'active'
         ON CONFLICT DO NOTHING
       )
       SELECT status FROM campaign`,
        [slug, parsed.data.email],
      );
      const status = rows[0]?.status ?? "upcoming";
      response.status(status === "active" ? 200 : 409).json({
        status: status === "active" ? "accepted" : status,
      });
    },
  );
  return router;
}
