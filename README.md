# NEBULYNX — Anime Production Intelligence Platform (CQRS)

A runnable **CQRS + event-driven microservices** platform covering five bounded contexts of
the [NEBULYNX specification](./.claude/prompts/prompt0.md) — Catalog, Production, Localization,
Rights and Global Release Orchestration — through **event ordering & stale-event protection**,
with two rich Next.js web apps and real-world anime data seeded on first boot.

The point of the architecture: each **write model** (one SQLite DB per command service) and the
**read models** (MongoDB) are different databases, synchronised **asynchronously** through
**RabbitMQ**. Writes return `202 Accepted` immediately; the read side catches up a moment
later. That visible gap *is* the demonstration.

```
Studio (Producer app, :3000)                 Insights (Consumer app, :3100)
   │ commands                                     │ queries only
   ▼                                              ▼
5 command services ──► SQLite write models    query-api ──► MongoDB (14 read models)
   │ transactional outbox (per service)           ▲
   ▼                                              │
RabbitMQ topic exchanges ──► projection-service (6 consumers, version-guarded)
   │        (events + commands)
   ├──► event-archive-service (append-only journal, replay/rebuild)
   └──► release-process-manager saga ◄──► 3 verification participants
```

## Run it (one command)

```bash
cp .env.example .env      # optional; sane defaults are baked in
docker compose up --build
```

First boot builds everything, then `seed-service` hydrates the platform **through the command
APIs** (never the databases): 12 real anime titles with MyAnimeList posters, ~170 episodes,
~36 productions in varied pipeline states, ~80 localization jobs, 25 distribution licenses and
8 release sagas (5 approve, 3 reject for three different reasons). The seed is idempotent —
fixed `Idempotency-Key`s make re-runs replay, not duplicate.

| URL | What |
|-----|------|
| http://localhost:3000 | **Studio** — producer/write console (catalog, production kanban, localization, rights, release scheduling, admin/rebuild) |
| http://localhost:3100 | **Insights** — consumer/read portal (executive dashboard, anime explorer, production intelligence, localization tracker, release center, rights watch) |
| http://localhost:15672 | RabbitMQ management UI (`nebulynx` / `nebulynx_dev_pw`) |

## Services

| service | role | store | port |
|---------|------|-------|------|
| `catalog-command` | Anime titles / seasons / episodes | SQLite `catalog.db` | 3011 |
| `production-command` | Episode production stage machine + blockers + delivery-ready; production verifier | SQLite `production.db` | 3001 |
| `localization-command` | Sub/dub job state machine; localization verifier | SQLite `localization.db` | 3012 |
| `rights-command` | Distribution licenses, exclusivity conflict checks; rights verifier | SQLite `rights.db` | 3013 |
| `release-process-manager` | Release saga: fans out 3 verification requests, aggregates verdicts, times out | SQLite `release.db` | 3014 |
| `event-archive-service` | Append-only event journal + `POST /admin/replay` | SQLite `archive.db` | 3015 |
| `projection-service` | 6 serialized consumers → 14 MongoDB read models; `POST /admin/projections/:collection/rebuild` | MongoDB (only writer) | 3003 |
| `query-api` | Read-only query surface over the read models | MongoDB (reader) | 3002 |
| `studio-web` / `insights-web` | Next.js apps (server-side proxies; the browser only talks to the web origin) | — | 3000 / 3100 |
| `seed-service` | One-shot demo-data hydration through the command APIs | — | (exits) |
| `rabbitmq` / `mongodb` / `busybox-*-init` | infrastructure | — | 5672/15672, 27017 |

Hard boundaries (by construction): command services never touch MongoDB, the query API never
touches SQLite, the projection service is the **only** MongoDB writer, and each verification
participant reads **only its own** write model.

## Command conventions (all write services)

Headers: `Idempotency-Key` (dedupes retried commands), `X-Correlation-Id` (tracing).
Optional `expectedVersion` in the body enables optimistic-concurrency checks.
Responses: `202` `{commandId, aggregateId, aggregateVersion, status, correlationId}`;
`404` unknown aggregate; `409` stale version; `422` domain-rule violation.

The production stage machine is strictly ordered and no-skip:
`PLANNED → SCRIPTING → STORYBOARDING → KEY_ANIMATION → IN_BETWEEN_ANIMATION → COLORING →
COMPOSITING → VOICE_RECORDING → EDITING → QUALITY_CONTROL → DELIVERY_READY → COMPLETED`.

## Reliability patterns demonstrated

- **Transactional Outbox** — aggregate state, domain event, outbox row(s) and idempotency
  record are written in one SQLite transaction; a background publisher publishes with
  **publisher confirms** (at-least-once), reclaiming stuck rows after crashes.
- **Consumer Inbox** — saga & verification consumers dedupe by `(consumer, messageId)` inside
  the same transaction that applies the message.
- **Optimistic concurrency** — `UPDATE … WHERE version = ?`; zero rows ⇒ `409`.
- **Event ordering & stale-event protection** — projections advance only on strictly newer
  `aggregateVersion` (atomic conditional Mongo updates); cross-context documents carry
  **per-source version guards** so one stream can never go stale against another; gaps are
  recorded to `projection_failures` (snapshots still apply — payloads are full state).
- **Saga / process manager** — release verification fans out over a commands exchange, the
  saga state machine tolerates duplicates, late responses and terminal-state races, and a
  sweeper times out sagas that never complete.
- **Event archive & projection rebuild** — every event is journaled; any read model can be
  dropped and rebuilt by replaying the archive (original `messageId`s + version guards make
  replay platform-safe).
- **Eventual consistency, made visible** — Studio shows write-model vs read-model versions
  converging after every command; Insights polls the read models live.

## Not in scope (later spec phases)

Retry/DLQ topology, OpenTelemetry tracing, blue/green projection cutover, the test pyramid,
ADRs & runbooks. The structure leaves clean seams to add these.
