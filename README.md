# NEBULYNX — CQRS Foundation

A runnable **CQRS + event-driven microservices** foundation extracted from the full
[NEBULYNX specification](./prompt0.md). It implements the spec's designated *first vertical
slice* — the **Production Management** bounded context — end to end, with an elegant
purple/violet **Next.js** SPA.

The point of the architecture: the **write model** (SQLite) and **read model** (MongoDB) are
different databases, synchronised **asynchronously** through **RabbitMQ**. Writes return
`202 Accepted` immediately; the read side catches up a moment later. That visible gap *is* the
demonstration.

```
Browser (SPA)
   │  commands                                   │ queries
   ▼                                             ▼
production-command ──► SQLite (write model)   query-api ──► MongoDB (read models)
   │  transactional outbox                        ▲
   ▼                                              │
Outbox Publisher ──► RabbitMQ (topic) ──► projection-service ──┘
        (publisher confirms)     (idempotent, version-checked)
```

## Run it

```bash
cp .env.example .env
docker compose up --build
```

Then open:

| URL | What |
|-----|------|
| http://localhost:3000 | **NEBULYNX SPA** (command console + read board + eventual-consistency visualizer) |
| http://localhost:3001 | Production Command API (write side) |
| http://localhost:3002 | Query API (read side) |
| http://localhost:15672 | RabbitMQ management UI (`nebulynx` / `nebulynx_dev_pw`) |

Smoke-test the whole flow from the shell:

```bash
bash scripts/smoke.sh
```

## Services

| service | role | store | port |
|---------|------|-------|------|
| `production-command` | Command API + aggregate + transactional outbox + outbox publisher | SQLite `production.db` | 3001 |
| `projection-service` | Consumes RabbitMQ → builds MongoDB read models (idempotent) | MongoDB (writer) | 3003 (health) |
| `query-api` | Read-only query endpoints | MongoDB (reader) | 3002 |
| `web` | Next.js purple/violet SPA (proxies to the APIs server-side) | — | 3000 |
| `rabbitmq` / `mongodb` / `busybox-production-init` | infrastructure | — | 5672/15672, 27017 |

Hard boundaries (enforced by construction): the command service never touches MongoDB, the
query API never touches SQLite, and the projection service is the **only** writer of MongoDB.

## Commands (write side)

| intent | endpoint |
|--------|----------|
| Start episode production | `POST /api/productions/start` |
| Start a production stage | `POST /api/productions/:id/stages/:stage/start` |
| Complete a production stage | `POST /api/productions/:id/stages/:stage/complete` |
| Report a blocker | `POST /api/productions/:id/blockers` |
| Resolve a blocker | `POST /api/productions/:id/blockers/resolve` |

Headers: `Idempotency-Key` (dedupes retried commands), `X-Correlation-Id` (tracing).
Optional `expectedVersion` in the body enables optimistic-concurrency checks.
Responses: `202` `{commandId, aggregateId, aggregateVersion, status, correlationId}`;
`409` on stale version; `422` on domain-rule violation.

The stage machine is strictly ordered and no-skip:
`PLANNED → SCRIPTING → STORYBOARDING → KEY_ANIMATION → IN_BETWEEN_ANIMATION → COLORING →
COMPOSITING → VOICE_RECORDING → EDITING → QUALITY_CONTROL → DELIVERY_READY → COMPLETED`.

## Queries (read side)

| endpoint | returns |
|----------|---------|
| `GET /api/productions?status=&page=&pageSize=` | paginated productions (bounded page size) |
| `GET /api/productions/:id?minVersion=N` | one production; `minVersion` = read-your-own-writes (bounded poll) |
| `GET /api/productions/at-risk` | blocked productions |
| `GET /api/dashboards/production-summary` | counts by status / stage |

## Reliability patterns demonstrated

- **Transactional Outbox** — aggregate state, domain event, outbox message and idempotency
  record are written in one SQLite transaction; a background **Outbox Publisher** publishes to
  RabbitMQ with **publisher confirms**, surviving crashes (at-least-once).
- **Optimistic concurrency** — `UPDATE … WHERE version = ?`; zero rows ⇒ `409`.
- **Idempotent, version-checked projection** — the read model advances only on strictly newer
  `aggregateVersion` (atomic conditional Mongo update); duplicates/stale events are ACKed
  safely; version gaps are recorded to `projection_failures`.
- **Standard integration-event envelope** — `messageId`, `messageType`, `schemaVersion`,
  `aggregateId/Type/Version`, `occurredAtUtc`, `correlationId`, `causationId`, `producer`,
  `payload`. Durable topic exchange, durable queue, persistent messages, manual acks.
- **Eventual consistency, made visible** — the SPA shows `SQLite vN` vs `MongoDB vM` and the
  convergence time after each command.

## Deferred (next phases of the full spec)

Release Saga / process manager; Catalog, Localization, Rights bounded contexts; retry/DLQ
topology; projection rebuild & blue/green; OpenTelemetry tracing; the full test pyramid;
ADRs & runbooks. The structure leaves clean seams to add these.

See [`CLAUDE.md`](./CLAUDE.md) for architecture notes aimed at future code changes.
