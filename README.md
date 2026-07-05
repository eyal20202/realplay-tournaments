# Tournaments Module

Bet ingestion, live leaderboard, and end-of-tournament results for RealPlay's backend. NestJS (Fastify) + Postgres/Prisma + Redis + BullMQ.

## How it works

- **Postgres** is the source of truth for tournaments and for *which bets have already been counted*. A unique constraint on `(tournamentId, externalBetId)` is what makes ingestion idempotent — no need to read-before-write, a duplicate just fails to insert.
- **Redis** (sorted set per tournament, key `tournament:<id>:leaderboard`) holds the live running score per player. `ZINCRBY` on write, `ZREVRANGE` on read. This is what the leaderboard endpoint serves — it never touches Postgres for scores.
- **BullMQ** schedules one delayed job per tournament (`delay = endsAt - now`, `jobId = tournamentId`) at creation time. When it fires, it reads the full Redis sorted set once and writes `FinalPlacement` rows to Postgres, then marks the tournament `FINALIZED`. Jobs live in Redis, so they survive an app restart.

```
POST /bet ──► for each tournament active at bet.createdAt:
                 insert ProcessedBet (tournamentId, externalBetId) ──► if new row: ZINCRBY leaderboard

GET /tournaments/:id/leaderboard ──► ZREVRANGE leaderboard (paginated)

tournament created ──► BullMQ job delayed until endsAt ──► ZREVRANGE (full) ──► upsert FinalPlacement rows, mark FINALIZED
```

(a fuller box-diagram of the same flow is at the bottom of this README, under [Architecture diagram](#architecture-diagram))

## Setup

Requires Node 20+, Docker.

```bash
npm install                   # postinstall also generates the Prisma client
docker compose up -d          # Postgres on :5432, Redis on :6379
cp .env.example .env
npx prisma migrate deploy     # applies prisma/migrations/20260701000000_init
npm run start:dev
```

The service listens on `:3000` (override with `PORT`).

> **Redis version note:** BullMQ requires Redis ≥ 5.0. If you already have a local Redis running on 6379 (common on dev machines, e.g. an old Windows Redis service), either stop it or remap the container port in `docker-compose.yml` and point `REDIS_PORT` at that instead. Also: `.env` is loaded via a plain `import 'dotenv/config'` at the very top of `main.ts`, not through `ConfigModule.forRoot()` — the queue/Redis providers read `process.env` at module-decoration time, which runs before Nest gets a chance to load the module tree, so `ConfigModule` would be too late to have any effect on them.

## Endpoints

**Create a tournament**
```bash
curl -X POST localhost:3000/tournaments \
  -H "Content-Type: application/json" \
  -d '{"name":"Weekend Cup","startsAt":"2026-07-01T00:00:00.000Z","endsAt":"2026-07-06T00:00:00.000Z"}'
```

**Submit a bet**
```bash
curl -X POST localhost:3000/bet \
  -H "Content-Type: application/json" \
  -d '{"externalBetId":"bet_123456","playerId":"player_42","amount":250,"currency":"USD","createdAt":"2026-07-02T12:30:00.000Z"}'
```
Response tells you which of the (possibly several) matching tournaments actually got credited vs. which were duplicates:
```json
{"externalBetId":"bet_123456","playerId":"player_42","matchedTournaments":1,"creditedTournaments":["<tournamentId>"]}
```
Resubmitting the same bet returns 200 again, but with `creditedTournaments: []` — the score is not increased twice.

**Leaderboard**
```bash
curl "localhost:3000/tournaments/<id>/leaderboard?limit=20&offset=0"
```
`limit` defaults to 20 (max 100), `offset` defaults to 0. `rank` accounts for the offset, so page 2 starts at rank 21, not 1.
```json
{"tournamentId":"...","limit":20,"offset":0,"totalPlayers":2,"entries":[{"rank":1,"playerId":"player_42","score":1200}]}
```

## Tests

```bash
npm test
```
Covers: crediting a bet inside a tournament window, duplicate `externalBetId` not double-counting, crediting the same bet into multiple overlapping tournaments, bets outside every window being a no-op, leaderboard rank ordering, and pagination offsets.

## Assumptions

- `startsAt <= createdAt <= endsAt` is inclusive on both ends, per the spec.
- Scores are sums of raw `amount` values, i.e. in cents (a score of 1200 means $12.00). `currency` is stored on each bet but **not converted** — amounts are summed as-is, which assumes a single currency per deployment. Supporting mixed currencies would need FX normalization at ingestion time (or per-currency leaderboards), which is a product decision, not a technical one.
- Final placements are written to the `FinalPlacement` table; the spec didn't list a read endpoint for them, so none is exposed — they're for downstream consumers (payouts, history) to query directly.
- A tournament's identity for dedup purposes is its Postgres `id`. `POST /tournaments` doesn't check for name/date collisions — creating "two identical tournaments" is allowed, since nothing in the spec says otherwise.
- `amount` must be a positive integer (cents). A zero or negative bet doesn't make sense as a wager and is rejected by validation rather than silently accepted.
- The leaderboard endpoint always reads live Redis data, even after a tournament has ended and been finalized — it's not redirected to `FinalPlacement`. That table exists specifically for "the durable, final record," which is a separate concern from "what does the live board show right now." Nothing in the spec says the live endpoint should change behavior post-finalization.
- A bet that arrives *after* a tournament has been finalized is not counted for it, even if its `createdAt` falls inside the window. Once `FinalPlacement` is written it's authoritative; crediting a late event would fork the live board away from the recorded results. The alternative — a grace period before the snapshot runs — is easy to add (schedule the job at `endsAt + grace`) but needs a product decision on how late is acceptable, so I kept the cutoff strict.
- No auth/rate limiting on `/bet` — out of scope for this exercise, but noted below.

## Tradeoffs / what I'd do differently for production

- **Cross-store consistency.** A bet write is a Postgres insert followed by a Redis increment — two systems, not one transaction. If the process dies between them, the bet is durably recorded as "processed" but the score never made it into Redis (undercounts, never double-counts). I chose this order deliberately: an undercount is recoverable (replay `ProcessedBet` rows for that tournament to rebuild the sorted set), whereas doing Redis first would risk double-crediting on a duplicate delivery, which is worse and not fixable. For production I'd add a periodic reconciliation job that recomputes a tournament's Redis leaderboard from `ProcessedBet` and diffs it against the live one.
- **N+1 on `/bet`.** A bet is checked against every currently-active tournament with a `findMany`, then one insert per match. Fine at the expected scale (a handful of concurrently running tournaments), but if that number grows large this should batch (`createManyAndReturn` with `skipDuplicates` lets you tell which rows were actually new in one round trip instead of N).
- **No idempotency key on `POST /tournaments`.** A retried request creates a second tournament. Given the spec only asked for bet-level idempotency, I left this alone rather than inventing a dedup key that wasn't asked for.
- **BullMQ job failure handling.** The finalize job retries (5x, exponential backoff) and is safe to retry since it's an upsert keyed on `(tournamentId, playerId)`, not an append. It isn't currently monitored/alerted on final failure — I'd wire that to whatever the team already uses for the workers app.
- **No API-level auth.** `/bet` in particular would need to be locked down (mTLS/service token from whatever internally calls it) before this could take real traffic.

## Project layout

```
src/
  prisma/        PrismaService (global)
  redis/         RedisService — leaderboard sorted-set operations, hides raw ioredis from feature code
  queue/         BullMQ queue registration + constants
  tournaments/   create + leaderboard endpoints, BullMQ snapshot processor
  bets/          bet ingestion
prisma/
  schema.prisma
  migrations/
```

## Architecture diagram

```
                             ┌───NestJS (Fastify)────┐        ┌───PostgreSQL───┐
                             │                       │        │                │
                             │ TournamentsController │        │   Tournament   │
 ┌──────Client──────┐        │    BetsController     │  ┌────►│  ProcessedBet  │
 │                  │        │                       │──┤     │ FinalPlacement │
 │ (Postman / curl) │───────►│  TournamentsService   │  │     └────────────────┘
 └──────────────────┘        │      BetsService      │  │
                             └───────────────────────┘  │     ┌─────────Redis──────────┐
                                                        │     │                        │
                                                        └────►│ leaderboard sorted set │
                                                              └────────────────────────┘

 · · · · · · · · · · · · · · · · · · · · · · · · · · · · · · · · · · · · · · · · · · · · · · · · ·
                  async — fires on the queue's own clock, no HTTP request involved

                             ┌─SnapshotProcessor─┐            ┌─────────Redis─────────┐
                             │                   │            │                       │
                             │  (BullMQ Worker)  │──┬────────►│ read full leaderboard │
                             │  fires at endsAt  │  │         └───────────────────────┘
                             └───────────────────┘  │
                                                    │         ┌───────PostgreSQL───────┐
                                                    │         │                        │
                                                    └────────►│ upsert FinalPlacement  │
                                                              │ set status = FINALIZED │
                                                              └────────────────────────┘
```

Top half is the synchronous request path (everything a client waits on). Bottom half runs on its own clock — nothing in `TournamentsService`/`BetsService` ever calls `SnapshotProcessor` directly; the only link between them is the shared BullMQ queue name.
