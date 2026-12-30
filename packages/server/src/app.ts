import {
  movieDiscoveryRequestSchema,
  ticketMatchesRequestSchema,
  ticketSummaryRequestSchema,
} from "@kartiseret/contracts/ticket-summary";
import {
  discoverMovie,
  discoveryClock,
  getTicketMatches,
  getTicketSummary,
} from "./public-data/ticket-summary.js";
import { androidAppLinkStatements } from "./android-app-links.js";
import {
  getCinemaDayDate,
  createShowtimeInclusionPredicate,
  addShowtimeCalendarDays,
} from "@kartiseret/contracts/showtime-day";
import { filterTheatersBySelections } from "@kartiseret/contracts/showtime-filters";
import { homepageCachePolicy } from "@kartiseret/contracts/homepage-featured";
import { timeCatalogStageSync } from "./catalog-timing.js";
import { withPublicationSnapshot } from "./public-data/snapshot.js";
import { PUBLICATION_REVISION_HEADER } from "@kartiseret/contracts/public-data";
import { createProtectedRouter } from "./protected/router.js";
import type { ProtectedRateLimitOptions } from "./protected/router.js";
import type { IdentityVerifier } from "./protected/identity.js";
import type { ProtectedWorkflowService } from "./protected/service.js";
import express, {
  type ErrorRequestHandler,
  type Request,
  type RequestHandler,
  type Router,
} from "express";
import type { Logger } from "pino";
import * as z from "zod";
import { createHash } from "node:crypto";
import { getPublicRouteRenderPath } from "@kartiseret/contracts/public-routes";
import { ipKeyGenerator, rateLimit, type Store } from "express-rate-limit";
import { isIP } from "node:net";
import { movieShowtimeShareStateSchema } from "@kartiseret/contracts/showtime-links";
import {
  getCinemaIdentityById,
  getCinemaPath,
} from "@kartiseret/contracts/cinema-identities";
import {
  CatalogDataIntegrityError,
  CatalogDatabaseError,
} from "./catalog/errors.js";
import {
  getMovieCatalog,
  getMovieByPermanentCode,
  getCinemathequeData,
  getCinemathequeLinks,
  getPublicTheaterData,
  getCinemaPageData,
  getShowtimeRange,
  getTicketAvailabilityShowtimes,
} from "./public-data/service.js";
import { PublicDataIntegrityError } from "./public-data/errors.js";
import type { PublicDataRepository } from "./public-data/repository.js";
import {
  publicShowtimeRangeQuerySchema,
  publicCinemathequeQuerySchema,
  PROGRAM_LINKS_HEADER,
  ticketLinkClickRequestSchema,
  tmdbTitleSearchQuerySchema,
  ticketAvailabilityQuerySchema,
} from "@kartiseret/contracts/public-data";
import {
  getNowPlayingMovies,
  type CatalogRepository,
} from "./catalog/service.js";
import { HttpError } from "./http-errors.js";
import type { TicketLinkClickWriter } from "./analytics/ticket-link-clicks.js";
import { createArtworkHandler } from "./artwork/route.js";
import { createSocialPreviewImageHandler } from "./artwork/social-preview-route.js";
import { createR2ImageStore, type R2ImageStore } from "./artwork/s3.js";
import {
  searchTmdbTitles,
  type TmdbSearchProvider,
} from "./public-data/tmdb-search.js";
import type { SocialProviderId } from "./auth/env.js";
import type { HomepageFeaturedService } from "./homepage/featured.js";
import type { PublicRouteRegistry } from "./page-routes.js";
import { resolveLegacyPublicRoute } from "./page-routes.js";
import {
  createRequestLogContext,
  getRequestLogContext,
  logErrorSafely,
  safeErrorSummary,
  serverLogger,
  withRequestLogContext,
} from "./logging.js";

const emptyQuerySchema = z.object({}).strict();

export interface AppLogger {
  error(message: string, error: unknown): void;
}

export interface AppDependencies {
  catalogRepository: CatalogRepository;
  publicDataRepository?: PublicDataRepository;
  logger?: AppLogger;
  requestLogger?: Logger;
  identityVerifier?: IdentityVerifier;
  protectedWorkflows?: ProtectedWorkflowService;
  authHandler?: RequestHandler;
  recipientRouter?: Router;
  notificationUnsubscribeRouter?: Router;
  trustedOrigins?: readonly string[];
  socialProviderIds?: readonly SocialProviderId[];
  tmdbSearch?: TmdbSearchProvider;
  protectedRateLimit?: ProtectedRateLimitOptions;
  publicRouteShareRateLimitStore?: Store;
  artworkStore?: R2ImageStore | null;
  homepageFeatures?: HomepageFeaturedService;
  publicRoutes?: PublicRouteRegistry;
  ticketLinkClickWriter?: TicketLinkClickWriter;
}

const defaultAppLogger: AppLogger = {
  error: (message, error) => {
    logErrorSafely("api_error", error, message);
  },
};

function routeTemplate(request: Request): string {
  const routePath = request.route?.path;
  if (typeof routePath !== "string") return "unmatched";
  return routePath.startsWith("/")
    ? routePath
    : `${request.baseUrl}${routePath}`;
}

function createRequestLoggingMiddleware(rootLogger: Logger): RequestHandler {
  return (request, response, next) => {
    const context =
      getRequestLogContext() ?? createRequestLogContext(rootLogger);
    const startedAt = performance.now();
    let completed = false;

    const complete = (outcome: "finished" | "aborted") => {
      if (completed) return;
      completed = true;
      const status = outcome === "aborted" ? 499 : response.statusCode;
      const level =
        outcome === "aborted"
          ? "warn"
          : status >= 500
            ? "error"
            : status >= 400
              ? "warn"
              : "info";
      try {
        context.logger[level](
          {
            event: "http_request_complete",
            method: request.method,
            route: routeTemplate(request),
            status,
            durationMs: Math.max(0, Math.round(performance.now() - startedAt)),
            outcome,
          },
          "HTTP request completed.",
        );
      } catch {
        // Diagnostics must never alter a response or interrupt shutdown.
      }
    };

    response.once("finish", () => complete("finished"));
    response.once("close", () => {
      if (!response.writableFinished) complete("aborted");
    });

    return withRequestLogContext(next, rootLogger, context.requestId);
  };
}

export function createApp({
  catalogRepository,
  publicDataRepository,
  logger = defaultAppLogger,
  requestLogger = serverLogger,
  identityVerifier,
  protectedWorkflows,
  authHandler,
  recipientRouter,
  notificationUnsubscribeRouter,
  trustedOrigins = [],
  socialProviderIds = [],
  tmdbSearch,
  protectedRateLimit,
  publicRouteShareRateLimitStore,
  artworkStore,
  homepageFeatures,
  publicRoutes,
  ticketLinkClickWriter,
}: AppDependencies) {
  const app = express();
  app.disable("x-powered-by");
  app.use(createRequestLoggingMiddleware(requestLogger));
  app.use(
    [
      "/api/auth",
      "/api/internal",
      "/api/v1/unsubscribe",
      "/api/v1/account",
      "/api/v1/auth",
      "/api/v1/preferences",
      "/api/v1/ticket-alerts",
      "/api/v1/coming-soon-watches",
      "/api/v1/ticket-passes",
      "/api/v1/ticket-link-clicks",
      "/api/v1/tmdb/search",
      "/api/v1/admin",
    ],
    (request, response, next) => {
      response.setHeader("Cache-Control", "no-store");
      response.vary(
        request.baseUrl === "/api/internal" ? "Authorization" : "Cookie",
      );
      next();
    },
  );
  if (authHandler) app.all("/api/auth/{*path}", authHandler);
  const summaryPath = "/api/v2/ticket-availability";
  app.use(
    [summaryPath, "/api/v1/showtimes/nearby"],
    (_request, response, next) => {
      response.setHeader("Cache-Control", "private, no-store");
      next();
    },
  );
  // Older app versions still poll this path. Never read entries or parse a submission.
  app.get("/api/v1/giveaway", (_request, response) => {
    response.setHeader("Cache-Control", "no-store");
    response.json({
      status: "completed",
      endsAt: null,
      announcementEnabled: false,
      serverNow: new Date().toISOString(),
    });
  });
  app.post("/api/v1/giveaway/entries", (_request, response) => {
    response.setHeader("Cache-Control", "no-store");
    response.status(409).json({ status: "completed" });
  });
  app.use(express.json({ limit: "100kb" }));
  app.get(
    ["/.well-known/assetlinks.json", "/api/v1/android/assetlinks"],
    (_request, response) => {
      const statements = androidAppLinkStatements();
      response.setHeader(
        "Cache-Control",
        statements.length ? "public, max-age=300" : "no-store",
      );
      response.status(statements.length ? 200 : 404).json(statements);
    },
  );
  app.get("/api/v1/auth/providers", (_request, response) => {
    response.json({ data: { providers: [...socialProviderIds] }, error: null });
  });
  if (publicRoutes) {
    const publicRouteShareLimiter = rateLimit({
      windowMs: 60_000,
      limit: 30,
      ...(publicRouteShareRateLimitStore
        ? { store: publicRouteShareRateLimitStore }
        : {}),
      standardHeaders: "draft-6",
      legacyHeaders: false,
      passOnStoreError: true,
      validate: { xForwardedForHeader: false },
      skip: (request) => {
        const candidate = process.env.VERCEL
          ? request.get("x-real-ip")
          : request.socket.remoteAddress;
        return !candidate || !isIP(candidate);
      },
      keyGenerator: (request) => {
        const candidate = process.env.VERCEL
          ? request.get("x-real-ip")
          : request.socket.remoteAddress;
        return candidate && isIP(candidate)
          ? `public-route-share:${ipKeyGenerator(candidate, 64)}`
          : `public-route-share:unavailable`;
      },
    });

    const resolveCinema = (cinemaId: string) => {
      const cinema = getCinemaIdentityById(cinemaId);
      return cinema ? getCinemaPath(cinema) : null;
    };
    app.get(
      "/api/v1/public-routes/cinema/:cinemaId",
      async (request, response, next) => {
        try {
          const route = resolveCinema(request.params.cinemaId ?? "");
          if (!route) {
            response.status(404).json({
              data: null,
              error: { code: "not_found", message: "Cinema not found." },
            });
            return;
          }
          response
            .setHeader("Cache-Control", "public, max-age=60, s-maxage=300")
            .json({ data: { path: route }, error: null });
        } catch (error) {
          next(error);
        }
      },
    );
    app.get(
      "/api/v1/public-routes/cinema/:cinemaId/open",
      async (request, response, next) => {
        try {
          const route = resolveCinema(request.params.cinemaId ?? "");
          if (!route) {
            response
              .status(404)
              .setHeader("Cache-Control", "no-store")
              .send("Cinema not found.");
            return;
          }
          response.redirect(302, route);
        } catch (error) {
          next(error);
        }
      },
    );

    const resolveLegacyPath = async (rawPath: unknown) => {
      if (typeof rawPath !== "string") return null;
      const input = resolveLegacyPublicRoute(rawPath);
      if (!input) return null;
      if (!publicDataRepository) return null;
      const movie = await getMovieByPermanentCode(
        publicDataRepository,
        input.destinationId,
      );
      if (!movie) return null;
      if (input.kind === "movie") return input.destinationId;
      const stored = await publicRoutes.getOrCreate({
        ...input,
        destinationKey: `${input.destinationKey}:tmdb:${movie.movie.tmdbId}`,
        payload: { ...input.payload, tmdbId: movie.movie.tmdbId },
      });
      return stored.code;
    };

    app.get("/api/v1/public-routes/legacy", async (request, response, next) => {
      const rawPath = request.query.path;
      if (typeof rawPath !== "string" || rawPath.length > 4_096) {
        response.status(400).json({
          data: null,
          error: {
            code: "invalid_request",
            message: "This page address cannot be converted.",
          },
        });
        return;
      }
      try {
        const route = await resolveLegacyPath(rawPath);
        if (!route) {
          response.status(404).json({
            data: null,
            error: { code: "not_found", message: "Page not found." },
          });
          return;
        }
        response
          .setHeader("Cache-Control", "no-store")
          .json({ data: { path: `/${route}` }, error: null });
      } catch (error) {
        next(error);
      }
    });

    app.get(
      "/api/v1/public-routes/legacy/open",
      async (request, response, next) => {
        try {
          const route = await resolveLegacyPath(request.query.path);
          if (!route) {
            response
              .status(404)
              .setHeader("Cache-Control", "no-store")
              .setHeader("X-Robots-Tag", "noindex, nofollow")
              .send("Page not found.");
            return;
          }
          response
            .setHeader("Cache-Control", "no-store")
            .redirect(302, `/${route}`);
        } catch (error) {
          next(error);
        }
      },
    );

    app.get("/api/v1/public-routes/:code", async (request, response, next) => {
      try {
        const route = await publicRoutes.getByCode(request.params.code ?? "");
        const renderPath = route ? getPublicRouteRenderPath(route) : null;
        const pinnedTmdbId =
          route?.kind === "share" ? route.payload.tmdbId : undefined;
        const currentTmdbId =
          typeof pinnedTmdbId === "string" && route
            ? await publicDataRepository?.findMovieCodeByCode(
                route.destinationId,
              )
            : undefined;
        if (
          !route ||
          !renderPath ||
          route.kind === "movie" ||
          route.kind === "cinema" ||
          (typeof pinnedTmdbId === "string" && pinnedTmdbId !== currentTmdbId)
        ) {
          response
            .status(404)
            .setHeader("Cache-Control", "no-store")
            .json({
              data: null,
              error: { code: "not_found", message: "Page not found." },
            });
          return;
        }
        response
          .setHeader(
            "Cache-Control",
            route.kind === "share"
              ? "no-store"
              : "public, max-age=60, s-maxage=300",
          )
          .json({ data: { route, renderPath }, error: null });
      } catch (error) {
        next(error);
      }
    });

    app.post(
      "/api/v1/public-routes/shares",
      publicRouteShareLimiter,
      async (request, response, next) => {
        const parsed = movieShowtimeShareStateSchema.safeParse(request.body);
        if (!parsed.success) {
          response.status(400).json({
            data: null,
            error: {
              code: "invalid_request",
              message: "This showtime selection cannot be shared.",
            },
          });
          return;
        }
        try {
          if (!publicDataRepository) {
            response.status(503).json({
              data: null,
              error: {
                code: "route_unavailable",
                message: "Showtime sharing is temporarily unavailable.",
              },
            });
            return;
          }
          const movie = await getMovieByPermanentCode(
            publicDataRepository,
            parsed.data.movieCode,
          );
          if (
            !movie ||
            (parsed.data.tmdbId && parsed.data.tmdbId !== movie.movie.tmdbId)
          ) {
            response.status(404).json({
              data: null,
              error: { code: "not_found", message: "Movie not found." },
            });
            return;
          }
          const state = {
            ...parsed.data,
            tmdbId: movie.movie.tmdbId,
            excludedCinemaIds: [
              ...new Set(parsed.data.excludedCinemaIds ?? []),
            ].sort(),
          };
          const fingerprint = JSON.stringify(state);
          const route = await publicRoutes.getOrCreate({
            destinationKey: `movie-share:${createHash("sha256").update(fingerprint).digest("hex")}`,
            kind: "share",
            destinationId: state.movieCode,
            payload: state,
          });
          response
            .setHeader("Cache-Control", "no-store")
            .status(201)
            .json({ data: { path: `/${route.code}` }, error: null });
        } catch (error) {
          next(error);
        }
      },
    );
  }
  if (homepageFeatures) {
    app.get("/api/v1/homepage/featured", async (_request, response, next) => {
      try {
        const result = await homepageFeatures.readPublic();
        const ranking = result.data.ranking;
        const policy = homepageCachePolicy(
          (await homepageFeatures.canCache(ranking?.revision))
            ? ranking?.refreshAt
            : undefined,
        );
        response.setHeader("Cache-Control", policy.cacheControl);
        if (policy.cacheTag)
          response.setHeader("Vercel-Cache-Tag", policy.cacheTag);
        response.json(result);
      } catch (error) {
        next(error);
      }
    });
  }
  const imageStore =
    artworkStore === undefined ? createR2ImageStore() : artworkStore;
  app.get(
    "/api/images/social/:version/:fingerprint/:filename",
    createSocialPreviewImageHandler(imageStore),
  );
  app.get(
    "/api/images/:version/:kind/:hash/:filename",
    createArtworkHandler(imageStore),
  );
  if (recipientRouter) app.use("/api/internal", recipientRouter);
  if (notificationUnsubscribeRouter)
    app.use("/api/v1/unsubscribe", notificationUnsubscribeRouter);

  app.get("/api/v1/health", (_request, response) => {
    response.json({ data: { status: "ok" }, error: null });
  });

  const ticketLinkClickLimiter = rateLimit({
    windowMs: 60_000,
    limit: 120,
    standardHeaders: "draft-6",
    legacyHeaders: false,
    validate: { xForwardedForHeader: false },
    skip: (request) => {
      const candidate = process.env.VERCEL
        ? request.get("x-real-ip")
        : request.socket.remoteAddress;
      return !candidate || !isIP(candidate);
    },
    keyGenerator: (request) => {
      const candidate = process.env.VERCEL
        ? request.get("x-real-ip")
        : request.socket.remoteAddress;
      return candidate && isIP(candidate)
        ? `ticket-link-click:${ipKeyGenerator(candidate, 64)}`
        : "ticket-link-click:unavailable";
    },
  });

  app.post(
    "/api/v1/ticket-link-clicks",
    ticketLinkClickLimiter,
    async (request, response, next) => {
      const parsed = ticketLinkClickRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        response.status(400).json({
          data: null,
          error: {
            code: "invalid_request",
            message: "The ticket link click is not valid.",
          },
        });
        return;
      }
      if (!ticketLinkClickWriter) {
        response.status(503).json({
          data: null,
          error: {
            code: "ticket_clicks_unavailable",
            message: "Ticket click tracking is temporarily unavailable.",
          },
        });
        return;
      }
      try {
        await ticketLinkClickWriter.recordClick(parsed.data);
        response.status(204).end();
      } catch (error) {
        next(error);
      }
    },
  );

  app.get("/api/v1/tmdb/search", async (request, response, next) => {
    const query = tmdbTitleSearchQuerySchema.safeParse(request.query);
    if (!query.success) {
      next(
        new HttpError(
          400,
          "invalid_request",
          "Enter a movie title with at least two characters.",
        ),
      );
      return;
    }
    if (!tmdbSearch || !publicDataRepository) {
      next(
        new HttpError(
          503,
          "tmdb_search_unavailable",
          "Title search is temporarily unavailable.",
        ),
      );
      return;
    }
    try {
      const titles = await searchTmdbTitles(
        query.data.query,
        tmdbSearch,
        publicDataRepository,
      );
      response.setHeader("Cache-Control", "private, no-store");
      response.json({ data: { titles }, error: null });
    } catch {
      next(
        new HttpError(
          503,
          "tmdb_search_unavailable",
          "Title search is temporarily unavailable.",
        ),
      );
    }
  });

  const publicationRead =
    (handler: RequestHandler): RequestHandler =>
    async (request, response, next) => {
      response.vary(PUBLICATION_REVISION_HEADER);
      const expected = request.get(PUBLICATION_REVISION_HEADER);
      try {
        await withPublicationSnapshot(
          publicDataRepository ?? catalogRepository,
          async (revision) => {
            response.setHeader(PUBLICATION_REVISION_HEADER, revision);
            await handler(request, response, next);
          },
          expected,
        );
      } catch (error) {
        response.setHeader("Cache-Control", "private, no-store");
        next(error);
      }
    };

  app.get(
    "/api/v1/catalog/now-playing",
    publicationRead(async (request, response, next) => {
      const query = emptyQuerySchema.safeParse(request.query);
      if (!query.success) {
        next(
          new HttpError(
            400,
            "invalid_request",
            "The request query is not supported.",
          ),
        );
        return;
      }

      try {
        const data = publicDataRepository
          ? await getMovieCatalog(publicDataRepository, "nowPlaying", (error) =>
              logger.error(
                "Movie-code lookup failed; catalog remains available without code hydration.",
                safeErrorSummary(error),
              ),
            )
          : {
              mode: "nowPlaying" as const,
              movies: await getNowPlayingMovies(catalogRepository),
              movieCodesStatus: "ready" as const,
            };
        response.setHeader("Cache-Control", "private, no-store");
        timeCatalogStageSync("response_json", () =>
          response.json({ data, error: null }),
        );
      } catch (error) {
        next(error);
      }
    }),
  );

  app.get(
    "/api/v1/catalog/coming-soon",
    publicationRead(async (request, response, next) => {
      const query = emptyQuerySchema.safeParse(request.query);
      if (!query.success) {
        next(
          new HttpError(
            400,
            "invalid_request",
            "The request query is not supported.",
          ),
        );
        return;
      }
      if (!publicDataRepository) {
        next(
          new CatalogDatabaseError(new Error("Public data is unavailable.")),
        );
        return;
      }
      try {
        const data = await getMovieCatalog(
          publicDataRepository,
          "comingSoon",
          (error) =>
            logger.error(
              "Movie-code lookup failed; catalog remains available without code hydration.",
              safeErrorSummary(error),
            ),
        );
        response.setHeader("Cache-Control", "private, no-store");
        timeCatalogStageSync("response_json", () =>
          response.json({ data, error: null }),
        );
      } catch (error) {
        next(error);
      }
    }),
  );

  const nearbyRead = publicationRead(async (request, response) => {
    response.setHeader("Cache-Control", "private, no-store");
    const list = z.array(z.string().max(120)).max(100);
    const selection = list.transform((items) => new Set(items));
    let input: unknown;
    try {
      input =
        request.method === "POST"
          ? request.body
          : JSON.parse(String(request.query.options));
    } catch {
      input = null;
    }
    const parsed = z
      .object({
        id: z.string().regex(/^[1-9][0-9]{0,8}$/),
        date: z.string().date(),
        exclude: list,
        showType: selection,
        screenFormat: selection,
        screeningTech: selection,
        dubLanguage: selection,
      })
      .strict()
      .safeParse(input);
    if (!parsed.success)
      throw new HttpError(
        400,
        "invalid_request",
        "Invalid availability request.",
      );
    if (!publicDataRepository?.nearbyRows)
      throw new CatalogDatabaseError(new Error("Missing availability reader"));
    const instant = new Date(),
      start = getCinemaDayDate(instant),
      include = createShowtimeInclusionPredicate(instant);
    const options = parsed.data;
    if (
      options.date < start ||
      options.date > (addShowtimeCalendarDays(start, 179) ?? start)
    )
      throw new HttpError(
        400,
        "invalid_request",
        "Date outside availability window.",
      );
    const choices = new Map<string, string>();
    const candidates =
      request.method === "POST" && publicDataRepository.discoveryRows
        ? (
            await publicDataRepository.discoveryRows(options.id, start, {
              ...discoveryClock(instant),
              city: "",
              date: options.date,
              schedules: true,
            })
          ).flatMap((row) =>
            row.screeningCity && row.cinema && row.dateOfShowing && row.showtime
              ? [
                  {
                    city: row.screeningCity,
                    date: row.dateOfShowing,
                    cinema: row.cinema,
                    time: row.showtime,
                    tech: row.screeningTech,
                    kind: row.screeningType,
                    dub: row.dubLanguage,
                  },
                ]
              : [],
          )
        : await publicDataRepository.nearbyRows(Number(options.id), start);
    for (const row of candidates) {
      if (
        choices.get(row.city) === options.date ||
        !include(row.date, row.time)
      )
        continue;
      const allowed = filterTheatersBySelections(
        [
          {
            theater: row.cinema,
            showtimes: [
              {
                time: row.time,
                screeningTech: row.tech ?? "",
                screeningType: row.kind ?? "",
                dubLanguage: row.dub,
              },
            ],
          },
        ],
        options,
        { screeningCity: row.city, excludedCinemaIds: options.exclude },
      );
      if (
        allowed.length &&
        (!choices.has(row.city) || row.date === options.date)
      )
        choices.set(row.city, row.date);
    }
    response.json({ data: Object.fromEntries(choices), error: null });
  });
  app.get("/api/v1/showtimes/nearby", nearbyRead);
  app.post("/api/v1/showtimes/nearby", nearbyRead);
  app.get(
    "/api/v1/showtimes",
    publicationRead(async (request, response, next) => {
      if (!publicDataRepository) {
        next(
          new CatalogDatabaseError(new Error("Public data is unavailable.")),
        );
        return;
      }
      const query = publicShowtimeRangeQuerySchema.safeParse(request.query);
      if (!query.success) {
        next(
          new HttpError(
            400,
            "invalid_request",
            "The showtime range query is invalid or exceeds the supported range.",
          ),
        );
        return;
      }
      try {
        const showtimes = await getShowtimeRange(
          publicDataRepository,
          query.data,
        );
        response.setHeader(
          "Cache-Control",
          request.get(PUBLICATION_REVISION_HEADER)
            ? "private, no-store"
            : "public, max-age=30, stale-while-revalidate=60",
        );
        response.json({ data: { showtimes }, error: null });
      } catch (error) {
        next(error);
      }
    }),
  );

  app.get(
    "/api/v1/cinematheques",
    publicationRead(async (request, response, next) => {
      if (!publicDataRepository) {
        next(
          new CatalogDatabaseError(new Error("Public data is unavailable.")),
        );
        return;
      }
      const query = publicCinemathequeQuerySchema.safeParse(request.query);
      if (!query.success) {
        next(
          new HttpError(
            400,
            "invalid_request",
            "The cinematheque range query is invalid or exceeds the supported range.",
          ),
        );
        return;
      }
      try {
        const data = await getCinemathequeData(
          publicDataRepository,
          query.data,
          (error) =>
            logger.error(
              "Cinematheque movie-code lookup failed; screenings remain available without code hydration.",
              safeErrorSummary(error),
            ),
        );
        // Only a revision-pinned, open city program can request commercial
        // links. Public cache entries and nationwide search keep the v1 shape.
        const links =
          query.data.city &&
          !query.data.endDate &&
          request.get(PUBLICATION_REVISION_HEADER) &&
          request.get(PROGRAM_LINKS_HEADER) === "1" &&
          process.env.KARTISERET_CINEMATHEQUES_BOOTSTRAP !== "v1"
            ? await getCinemathequeLinks(publicDataRepository, data)
            : null;
        response.setHeader(
          "Cache-Control",
          request.get(PUBLICATION_REVISION_HEADER)
            ? "private, no-store"
            : "public, max-age=30, stale-while-revalidate=60",
        );
        response.json({ data: links ? { ...data, links } : data, error: null });
      } catch (error) {
        next(error);
      }
    }),
  );

  app.get(
    "/api/v1/cinemas/:cinemaId",
    publicationRead(async (request, response, next) => {
      if (!publicDataRepository) {
        next(
          new CatalogDatabaseError(new Error("Public data is unavailable.")),
        );
        return;
      }
      const cinemaId = z
        .string()
        .regex(/^[A-Za-z0-9_-]{8,24}$/)
        .safeParse(request.params.cinemaId);
      if (!cinemaId.success) {
        response.setHeader("Cache-Control", "no-store");
        next(new HttpError(404, "cinema_not_found", "Cinema not found."));
        return;
      }
      try {
        const data = await getCinemaPageData(
          publicDataRepository,
          cinemaId.data,
        );
        if (!data) {
          response.setHeader("Cache-Control", "no-store");
          next(new HttpError(404, "cinema_not_found", "Cinema not found."));
          return;
        }
        response.setHeader(
          "Cache-Control",
          request.get(PUBLICATION_REVISION_HEADER)
            ? "private, no-store"
            : "public, max-age=30, stale-while-revalidate=60",
        );
        response.json({ data, error: null });
      } catch (error) {
        response.setHeader("Cache-Control", "no-store");
        next(error);
      }
    }),
  );

  app.get(
    "/api/v1/theaters",
    publicationRead(async (request, response, next) => {
      if (!publicDataRepository) {
        next(
          new CatalogDatabaseError(new Error("Public data is unavailable.")),
        );
        return;
      }
      const query = emptyQuerySchema.safeParse(request.query);
      if (!query.success) {
        next(
          new HttpError(
            400,
            "invalid_request",
            "The request query is not supported.",
          ),
        );
        return;
      }
      try {
        const data = await getPublicTheaterData(publicDataRepository);
        response.setHeader(
          "Cache-Control",
          request.get(PUBLICATION_REVISION_HEADER)
            ? "private, no-store"
            : "public, max-age=3600, stale-while-revalidate=86400",
        );
        response.json({ data, error: null });
      } catch (error) {
        next(error);
      }
    }),
  );

  app.post(summaryPath + "/discover", (request, response, next) => {
    const parsed = movieDiscoveryRequestSchema.safeParse(request.body);
    if (
      !parsed.success ||
      Object.keys(request.query).length ||
      (parsed.data.kind === "schedule" &&
        parsed.data.commercialOnly &&
        parsed.data.ifEmpty) ||
      ((parsed.data.kind === "matches" || parsed.data.kind === "bookings") &&
        parsed.data.offset > 0 &&
        !request.get(PUBLICATION_REVISION_HEADER)) ||
      (parsed.data.kind === "bookings" &&
        parsed.data.batch !== undefined &&
        parsed.data.offset < parsed.data.batch)
    ) {
      next(
        new HttpError(
          400,
          "invalid_request",
          "Invalid movie discovery request.",
        ),
      );
      return;
    }
    const input = parsed.data;
    return publicationRead(async (_request, response) => {
      if (!publicDataRepository)
        throw new CatalogDatabaseError(new Error("Missing discovery reader"));
      response.json({
        data: await discoverMovie(publicDataRepository, input),
        error: null,
      });
    })(request, response, next);
  });
  app.post(summaryPath + "/matches", (request, response, next) => {
    const parsed = ticketMatchesRequestSchema.safeParse(request.body);
    if (
      !parsed.success ||
      Object.keys(request.query).length ||
      (parsed.data.offset > 0 && !request.get(PUBLICATION_REVISION_HEADER))
    ) {
      next(
        new HttpError(
          400,
          "invalid_request",
          "Invalid ticket matches request.",
        ),
      );
      return;
    }
    const input = parsed.data;
    return publicationRead(async (_request, response) => {
      if (!publicDataRepository)
        throw new CatalogDatabaseError(
          new Error("Missing availability reader"),
        );
      const data = await getTicketMatches(publicDataRepository, input);
      response.json({ data, error: null });
    })(request, response, next);
  });
  app.post(summaryPath, (request, response, next) => {
    const parsed = ticketSummaryRequestSchema.safeParse(request.body);
    if (!parsed.success || Object.keys(request.query).length) {
      next(
        new HttpError(
          400,
          "invalid_request",
          "Invalid ticket summary request.",
        ),
      );
      return;
    }
    const input = parsed.data;
    return publicationRead(async (_request, response) => {
      if (!publicDataRepository)
        throw new CatalogDatabaseError(
          new Error("Missing availability reader"),
        );
      const data = await getTicketSummary(publicDataRepository, input);
      response.json({ data, error: null });
    })(request, response, next);
  });

  app.get(
    "/api/v1/ticket-availability",
    publicationRead(async (request, response, next) => {
      if (!publicDataRepository) {
        next(
          new CatalogDatabaseError(new Error("Public data is unavailable.")),
        );
        return;
      }
      const query = ticketAvailabilityQuerySchema.safeParse(request.query);
      if (!query.success) {
        next(
          new HttpError(
            400,
            "invalid_request",
            "The ticket-availability query is invalid.",
          ),
        );
        return;
      }
      try {
        const showtimes = await getTicketAvailabilityShowtimes(
          publicDataRepository,
          query.data.tmdbId,
          query.data.fromDate,
        );
        response.setHeader(
          "Cache-Control",
          request.get(PUBLICATION_REVISION_HEADER)
            ? "private, no-store"
            : "public, max-age=30, stale-while-revalidate=30",
        );
        response.json({ data: { showtimes }, error: null });
      } catch (error) {
        next(error);
      }
    }),
  );

  if (identityVerifier && protectedWorkflows)
    app.use(
      "/api/v1",
      createProtectedRouter(
        identityVerifier,
        protectedWorkflows,
        trustedOrigins,
        protectedRateLimit,
      ),
    );

  app.use((_request, _response, next) => {
    next(
      new HttpError(404, "not_found", "The requested API route was not found."),
    );
  });

  const errorHandler: ErrorRequestHandler = (
    error,
    _request,
    response,
    next,
  ) => {
    void next;
    if (error instanceof HttpError) {
      if (error.status >= 500)
        logger.error(
          "Protected API request failed.",
          safeErrorSummary(error.cause),
        );
      response.status(error.status).json({
        data: null,
        error: { code: error.code, message: error.message },
      });
      return;
    }

    if (
      error instanceof SyntaxError &&
      typeof error === "object" &&
      error !== null &&
      "type" in error &&
      error.type === "entity.parse.failed"
    ) {
      response.status(400).json({
        data: null,
        error: {
          code: "invalid_request",
          message: "The JSON request body is invalid.",
        },
      });
      return;
    }

    if (
      typeof error === "object" &&
      error !== null &&
      "type" in error &&
      error.type === "entity.too.large"
    ) {
      response.status(413).json({
        data: null,
        error: {
          code: "invalid_request",
          message: "The JSON request body is too large.",
        },
      });
      return;
    }

    if (error instanceof CatalogDatabaseError) {
      logger.error(
        "Catalog database query failed.",
        safeErrorSummary(error.cause),
      );
      response.status(503).json({
        data: null,
        error: {
          code: "catalog_unavailable",
          message: "The catalog is temporarily unavailable.",
        },
      });
      return;
    }

    if (error instanceof PublicDataIntegrityError) {
      logger.error(
        "Public theater or city metadata did not match the public contract.",
        { name: error.name, code: error.kind },
      );
      response.status(500).json({
        data: null,
        error: {
          code: error.kind,
          message: "The theater and city data is temporarily unavailable.",
        },
      });
      return;
    }

    if (
      error instanceof CatalogDataIntegrityError ||
      error instanceof z.ZodError
    ) {
      logger.error(
        "Catalog data did not match the public contract.",
        safeErrorSummary(error),
      );
      response.status(500).json({
        data: null,
        error: {
          code: "invalid_catalog_data",
          message: "The catalog data is temporarily unavailable.",
        },
      });
      return;
    }

    logger.error("Unhandled API request error.", safeErrorSummary(error));
    response.status(500).json({
      data: null,
      error: {
        code: "internal_error",
        message: "The request could not be completed.",
      },
    });
  };

  const jsonBodyErrorHandler: ErrorRequestHandler = (
    error,
    request,
    response,
    next,
  ) => {
    if (request.path.startsWith("/api/") && error) {
      errorHandler(error, request, response, next);
      return;
    }
    next(error);
  };

  app.use(jsonBodyErrorHandler);
  app.use(errorHandler);

  return app;
}
