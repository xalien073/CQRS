# NEBULYNX Architecture Deck — Full Transcript

_Companion to `NEBULYNX-Architecture-Deck.pptx`. Every slide is described twice: **Visual** (what is on the slide) and **Narration** (the spoken walkthrough). The same text lives in each slide's speaker notes._

## Slide 1 — Title

**Visual:** Title slide. Large NEBULYNX wordmark, subtitle naming the platform domains, and a line noting the deck is designed for low-vision review.

**Narration:** Welcome. This deck walks through NEBULYNX, a working anime production intelligence platform built to demonstrate CQRS and event-driven microservices end to end: five bounded contexts, two web applications, a release-orchestration saga, an event archive with projection rebuild, and a one-command Docker Compose bring-up. Everything described here is running code, not a paper design.

## Slide 2 — How to walk through this deck

**Visual:** A plain bulleted list, no diagram.

**Narration:** Three ways to consume this material. First, the slides themselves: every slide holds one idea, minimum 18-point text, and white-on-dark contrast of roughly sixteen to one. Second, the speaker notes: every slide's notes begin with a VISUAL line that describes in words what the slide shows, followed by the full narration — so nothing is conveyed by graphics alone. Third, the companion file NEBULYNX-Architecture-Deck-Transcript.md contains the complete transcript as plain markdown, readable at any zoom level or with a screen reader. Diagrams never rely on color alone; every element is labeled with text.

## Slide 3 — The domain: five bounded contexts

**Visual:** Five labeled boxes in a row: Catalog, Production, Localization, Rights, Release Orchestration. A caption underneath states each context owns its own database and API.

**Narration:** NEBULYNX models a global anime distribution business as five bounded contexts. Catalog owns titles, seasons and episodes — the master data, with real anime metadata and posters. Production owns each episode's twelve-stage pipeline from scripting to delivery, including blockers and stage rejections. Localization owns subtitle and dub jobs with their own state machine from request through QC to approval. Rights owns distribution licenses: territories, channels, exclusivity and time windows. Release Orchestration owns the decision "may this episode go live on this platform, in this territory, at this time" — which requires evidence from the other three operational contexts. Each context is a separate microservice with its own private SQLite write database; no context ever reads another's tables.

## Slide 4 — Why CQRS + events for this domain

**Visual:** Two columns. Left column titled "The tension", right column titled "The resolution". Three bullets each.

**Narration:** Why this architecture? The write side and read side of this business want opposite things. Writes need strict invariants: you cannot skip a production stage, cannot approve localization twice, cannot grant two exclusive licenses over the same window — that calls for small, transactional, normalized models. Reads want the opposite: an executive dashboard aggregates all five contexts; an anime detail page joins catalog, production, localization and releases into one document; poster grids need denormalized, query-shaped data. CQRS resolves the tension: each command service owns a small SQLite write model enforcing its invariants synchronously, while fourteen purpose-built MongoDB read models are fed asynchronously through RabbitMQ. The cost is eventual consistency — and rather than hiding that cost, the platform makes it visible and safe, which is most of what this deck is about.

## Slide 5 — Architecture at 30,000 feet

**Visual:** A left-to-right pipeline of five boxes connected by arrows: Web Apps, then Command Services with SQLite, then RabbitMQ, then Projection Service with MongoDB, then Query API. A return arrow runs from Query API back to Web Apps, labeled "queries".

**Narration:** Here is the whole platform in one picture, read left to right. Users act in two Next.js web apps: Studio, the producer console, and Insights, the read-only analytics portal. Commands flow to one of five command services; each validates against its aggregate and commits to its own SQLite database, returning 202 Accepted immediately. In the same transaction, an integration event is written to an outbox table; a background publisher delivers it to RabbitMQ topic exchanges. The projection service consumes those events and maintains fourteen MongoDB read models. The query API serves those read models back to both web apps. Two hard boundaries make the system honest: command services never touch MongoDB, and the projection service is the only writer of MongoDB. The visible gap between a 202 on the left and the updated read model on the right is eventual consistency — the platform measures and displays it rather than pretending it away.

## Slide 6 — The write side: five command services

**Visual:** A table with four columns: Service, Port, Owns, Also acts as. Five rows, one per command service.

**Narration:** The write side is five Node.js services, each exposing intent-based commands — never CRUD. Catalog-command on port 3011 owns anime titles with their seasons and episodes as one aggregate. Production-command on 3001 owns the episode production aggregate and its strictly-ordered, no-skip stage machine. Localization-command on 3012 owns sub and dub jobs. Rights-command on 3013 owns distribution licenses and enforces exclusivity conflicts inside the command transaction using a range query over its own write model. Release-process-manager on 3014 owns the release saga state. Note the last column: production, localization and rights each also act as a verification participant for the release saga — answering "is this episode ready", "is the localization approved", "does a license cover this window" — always by reading only their own write model. All five share one command envelope: Idempotency-Key and X-Correlation-Id headers in, a 202 with commandId, aggregateId and aggregateVersion out; 409 on version conflicts, 422 on domain-rule violations.

## Slide 7 — Inside a command: one ACID transaction

**Visual:** Four stacked boxes with downward arrows: 1 Idempotency replay check, 2 Load aggregate and run domain logic, 3 One SQLite transaction writing four things, 4 Return 202. Box 3 is emphasized with a green border and lists the four writes: new state, domain event, outbox rows, idempotency record.

**Narration:** Follow one command through a service. Step one: if the Idempotency-Key was seen before, the stored response is replayed immediately — no re-execution, so client retries are free. Step two: the aggregate is loaded and pure domain logic runs — stage machines, invariants, exclusivity checks; violations map to 422, version conflicts to 409 via an optimistic UPDATE WHERE version equals the expected value. Step three is the heart of the pattern: a single SQLite ACID transaction writes four things together — the new aggregate state, an append-only domain event, one or more outbox message rows, and the idempotency record. Because they commit atomically, there is no window where state changed but the event is lost, or vice versa. Step four: respond 202 with the new aggregate version — the client now knows exactly which version to wait for on the read side.

## Slide 8 — Transactional Outbox: reliable publication

**Visual:** Three boxes left to right: Outbox table (SQLite) with states PENDING → PUBLISHING → PUBLISHED, then Publisher loop, then RabbitMQ. Arrows connect them; a caption lists the guarantees.

**Narration:** The outbox publisher is a background loop in every command service. It claims PENDING rows — ordered by creation time, then rowid, so same-millisecond events keep their true order — marks them PUBLISHING, publishes to RabbitMQ on a confirm channel, and only after the broker acknowledges does it mark them PUBLISHED. If the service crashes mid-flight, rows stuck in PUBLISHING are reclaimed after a timeout and re-published. The net guarantee is at-least-once delivery: an event can be delivered twice, but can never be lost. Duplicates are the consumer's problem — and every consumer in this platform is built to shrug them off, as later slides show. Two more details matter: the message ID is the outbox row ID, so a re-publish carries the same identity, making downstream deduplication trivial; and each row can override its target exchange — that is how the saga's verification requests ride the commands exchange while everything else rides the events exchange.

## Slide 9 — Messaging topology: two exchanges, owned queues

**Visual:** A table of the main queues: queue name, binds to, owner. Above it, two labeled chips: events exchange and commands exchange.

**Narration:** Two durable topic exchanges separate concerns. nebulynx.integration.events carries facts — things that happened, published by every command service. nebulynx.integration.commands carries the saga's verification requests — asks, not facts. Eleven durable queues bind with explicit routing patterns, and every queue has exactly one owning consumer, so scaling and failure isolation are per-concern. The projection service owns five queues, one per context, so a slow catalog projection never starves production events. The three verification participants own one queue each on the commands exchange. The saga owns its response queue. And two wildcard queues bind to everything on the events exchange: the archive journals every event, and the executive projection recomputes portfolio KPIs. Routing keys are versioned — production.stage.completed.v1 — giving schema evolution a seam.

## Slide 10 — The event envelope: full-state snapshots

**Visual:** A code-style card listing envelope fields, next to three bullets explaining the snapshot decision.

**Narration:** Every integration event shares one envelope: messageId, messageType, schemaVersion, aggregateId, aggregateType, aggregateVersion, occurredAtUtc, correlationId, causationId, producer, and the payload. Two deliberate choices deserve an architect's attention. First, payloads are full state snapshots of the aggregate, not deltas. That makes every event self-sufficient: a projection can rebuild its document from any single event, gaps do not corrupt read models, and replay never needs to walk history in order to reconstruct meaning. The trade-off is larger messages — acceptable at this domain's event sizes. Second, correlation and causation IDs thread through everything: a button click in Studio can be traced through the command, its events, the saga's verification requests, the verifiers' responses, and the final projection update.

## Slide 11 — Projections: 6 consumers → 14 read models

**Visual:** Left box: projection service listing six consumers. Right box: MongoDB listing example read models. An arrow connects them. Caption notes serialized consumption and checkpoints.

**Narration:** The projection service runs six consumers — catalog, production, localization, rights, release, and executive — each on its own queue. A subtle but critical detail: the AMQP client fires message callbacks without awaiting them, so handlers are chained on a promise to guarantee serialized, in-order processing per consumer; combined with the rowid-ordered outbox this preserved exact version order in testing. Each consumer maintains purpose-built MongoDB documents: the episode production dashboard, a stage-by-stage timeline, a risk dashboard, studio workload rollups, localization progress, the rights expiration dashboard, the release saga dashboard, calendars, and the star of the next slides — the cross-context anime detail view. The executive consumer is different by design: instead of incrementing counters per event, it debounces and recomputes the whole portfolio dashboard from the other read models, making it idempotent by construction and self-healing under replay. Consumers acknowledge a message only after the document write and checkpoint land — transient failures requeue rather than drop.

## Slide 12 — Event ordering & stale-event protection

**Visual:** A three-row decision list: incoming version lower or equal to stored — ignore; version skips ahead — record gap, apply anyway; otherwise — atomic conditional update. Below, one line of pseudo-query.

**Narration:** This slide is the heart of read-side correctness. At-least-once delivery plus re-publishes plus replays mean a projection will see duplicates and can see events out of order. Every projection write is therefore guarded by the aggregate version. If the incoming version is less than or equal to what is stored, the event is stale or duplicate — acknowledged and ignored. If it skips ahead, a gap is recorded to a projection-failures collection for observability, but the snapshot is applied anyway, because full-state payloads make newer strictly better. The application itself is an atomic conditional update — filter on projectionVersion less than incoming, set the new document — so even two racing consumers cannot regress a document; the loser's write matches zero documents. This one guard makes the entire platform replay-tolerant: you can re-publish any slice of history at any time and read models can only move forward.

## Slide 13 — One document, four contexts, per-source guards

**Visual:** A large card representing the anime detail document with four labeled sections: catalog subdocument, productions map, localizations map, releases map. Each section shows its own version guard key.

**Narration:** The anime detail view powers the richest page in Insights: hero art and metadata, per-episode production progress, the localization matrix, and upcoming releases — one MongoDB document fed by four independent event streams. A single version guard cannot work here: catalog version seven and production version three are unrelated counters. So the document carries a versions map with one guard per source: versions.catalog for the catalog subdocument, and a separate guard per production, per localization job, and per release saga inside their respective maps. Each stream advances only its own section, atomically, under its own guard — so a burst of localization events can never make the catalog section stale, and vice versa. Derived rollups like completion percentages are computed at query time in the query API, keeping the projection write simple and conflict-free.

## Slide 14 — The client contract: living with 202

**Visual:** A four-step numbered flow: send command, receive 202 with version N, poll read model with minVersion=N, UI shows converged. A caption describes the visualizer in Studio.

**Narration:** How do users live with eventual consistency? Through an explicit contract. Step one: Studio sends a command with an idempotency key. Step two: the service replies 202 with the new aggregate version — call it N. Step three: the client asks the query API for that aggregate with minVersion equals N; the query API polls its read model with a bounded deadline and returns either the converged document or a 202 projection-not-ready that the client can retry. Step four: the UI flips to converged. Studio turns this into a teaching tool: after every command it displays the write-model version and the read-model version side by side with the convergence time — typically tens of milliseconds locally. This is the fundamental touchpoint discipline: read-your-own-writes as an explicit, bounded protocol, not an accident of timing.

## Slide 15 — The release saga: three-way verification

**Visual:** Center box: release process manager. One arrow fans out to three verifier boxes: production, localization, rights. Arrows return with verdicts. All communication annotated as going through RabbitMQ.

**Narration:** Scheduling a release is the platform's cross-context transaction — and it is deliberately not a distributed ACID transaction. It is a saga. When Studio schedules a release, the process manager persists saga state and, in the same outbox transaction, emits three verification requests onto the commands exchange: production — is this episode delivery-ready; localization — is an approved job in place for this language and territory; rights — does an active license cover this territory, channel and date. Each verifier answers by reading only its own write model, and records the request in a consumer inbox in the same transaction as its response — so duplicate requests produce duplicate-safe answers. Responses flow back as events; the saga applies each verdict idempotently, guarded against duplicates, late arrivals, and terminal-state races. Three VERIFIED verdicts approve the release; any REJECTED verdict rejects it with accumulated reasons; and a timeout sweeper fails sagas whose answers never arrive.

## Slide 16 — Saga safety rails — and live outcomes

**Visual:** Left: four bullets naming the safety mechanisms. Right: a small table of the eight seeded sagas: five approved, three rejected with distinct reasons.

**Narration:** Four rails keep the saga honest under failure. Consumer inboxes deduplicate every message by consumer name and message ID inside the applying transaction. Terminal-state guards make verdicts arriving after approval or rejection no-ops. Optimistic concurrency turns racing writers into a retry — the losing transaction is NACKed and redelivered. And the timeout sweeper closes sagas that never hear back. The right side shows real outcomes from the seeded system: eight release requests — five approved end to end, and three rejected for three different reasons: an episode that was not delivery-ready, a German dub that had not passed QC, and a theatrical release with no covering license. Each rejection carries its human-readable reasons on the saga dashboard, which the Release Center in Insights renders as a kanban of verification lanes.

## Slide 17 — Event archive & projection rebuild

**Visual:** Three boxes: Archive journal (binds to everything), Replay endpoint, Rebuild flow (drop collection, replay slice, guards restore exact state). Arrows left to right.

**Narration:** Read models are disposable by design. The event archive service binds a wildcard queue to the events exchange and journals every envelope — deduplicated by message ID — into an append-only store; the seeded system holds about thirteen hundred events. Its replay endpoint re-publishes any slice — by binding pattern, aggregate, or time — with the original message IDs and an x-replay header, ordered by aggregate and version. Rebuilding a projection is then a two-step admin action, available as buttons in Studio's admin page: drop the collection, replay the matching slice, and the version guards reconstruct exact state. Because every consumer in the platform tolerates duplicates — archive by primary key, projections by version guard, saga by inbox — replay is safe platform-wide, not just for the projection being rebuilt. This was verified live: collections dropped and rebuilt to identical versions.

## Slide 18 — Idempotency at every layer

**Visual:** A four-row ladder. Each row names a layer and its dedupe mechanism: client commands, event publication, projections, saga and verifiers.

**Narration:** Exactly-once processing does not exist in distributed systems; NEBULYNX gets the same effect by making every layer idempotent. At the command layer, the Idempotency-Key header and the processed-commands table replay stored responses, so client and seed retries cannot double-execute. At the publication layer, message IDs equal outbox row IDs, so re-publishes carry stable identity. At the projection layer, version guards make duplicate or stale events no-ops. At the saga layer, consumer inboxes plus terminal-state guards absorb duplicate requests and verdicts. Even the demo data honors the discipline: the seed service drives roughly thirteen hundred commands through the public APIs with fixed idempotency keys — running it twice changes nothing. That is the practical test of the whole ladder.

## Slide 19 — Failure modes → designed recoveries

**Visual:** A two-column table: failure on the left, recovery on the right, six rows.

**Narration:** Walk the failure catalog. If RabbitMQ is down, commands still succeed — events accumulate as PENDING outbox rows and drain when the broker returns. If the projection service is down, queues are durable and messages persistent; projections catch up on restart, and version guards absorb any redeliveries. If a command service crashes after commit but before publish, outbox reclaim re-publishes with the same message ID — downstream dedupes. A poison message is recorded to the failures collection and dropped rather than poisoning the queue. A concurrent write conflict surfaces as a 409 to the caller or a NACK-and-retry inside the saga. And if a read model is corrupted or its shape must change, you drop and rebuild it from the archive. Every recovery is a property of the running design — none requires manual data surgery.

## Slide 20 — Two apps, two sides of CQRS

**Visual:** Two large cards side by side. Left: Studio, the producer console, listing its pages and write-side touchpoints. Right: Insights, the analytics portal, listing its pages and its single read-side touchpoint.

**Narration:** The experience layer makes the architecture tangible. Studio, on port 3000, is the write side's face: catalog management with poster art, a production kanban across the twelve stages, localization workflows, rights administration, release scheduling with a live three-lane saga tracker, and an admin page for archive stats and projection rebuilds. Its server-side proxy fans out to five command services plus the query, projection, and archive services — the browser never talks to internal services directly. Insights, on port 3100, is the read side's face: executive dashboard, anime explorer with detail pages, production intelligence, localization tracker, release center with calendar and saga board, and rights watch. Architecturally the important line is its touchpoint list: exactly one upstream, the query API. Nothing in Insights can mutate state — the CQRS boundary is enforced by network shape, not by convention.

## Slide 21 — One command to a living platform

**Visual:** A command-line card showing "docker compose up --build", followed by a by-the-numbers strip: services, events, seeded entities, and the two app URLs.

**Narration:** The entire platform boots with one command: docker compose up dash dash build. Compose brings up RabbitMQ and MongoDB with health checks, initializes six named volumes for the SQLite stores, starts all nine services and both web apps, and then a one-shot seed service hydrates everything through the public command APIs — never through the databases — so seed data exercises the same outbox, broker, and projection pipeline as real traffic. The numbers from the latest clean acceptance run: twelve real anime titles, one hundred seventy-two episodes, thirty-six productions in varied pipeline states, eighty localization jobs, twenty-five licenses, eight release sagas settling five approved and three rejected; one thousand two hundred ninety-one commands accepted with zero failures, and about thirteen hundred events in the archive. Studio on localhost three thousand, Insights on thirty-one hundred, RabbitMQ console on fifteen six seventy-two.

## Slide 22 — Hard boundaries — enforced by construction

**Visual:** Five bullet statements, each a boundary rule.

**Narration:** For enterprise architects, the governance story is that the boundaries are structural, not aspirational. Command services have no MongoDB client — they physically cannot read the read models. The projection service is the single writer of MongoDB; the query API holds a read-only view of it. Each verification participant answers only from its own write model — rights never peeks at production's tables. Contexts share messaging contracts — the envelope, routing keys, payload schemas — never domain models or databases; the shared library contains messaging plumbing only. And the consumer web app can only reach the query API, making the read side's purity a property of the network topology. These constraints are what keep the system evolvable: any context can be reworked internally, rescaled, or re-platformed as long as its events keep their contract.

## Slide 23 — Deliberate deferrals — the clean seams

**Visual:** Four bullets naming deferred capabilities and the seam each would attach to.

**Narration:** What was deliberately deferred, and where it attaches. Retry and dead-letter topology: today a poison message is recorded and dropped; per-queue DLQs with retry counts slot into the topology module all queues are asserted from. Distributed tracing: correlation and causation IDs already flow end to end, so OpenTelemetry spans attach to existing plumbing rather than requiring new context propagation. Blue-green projection rebuild: today rebuild drops in place; building to a shadow collection and cutting reads over removes even that window, layered on the same archive replay. And the test pyramid plus ADRs and runbooks — omitted by scope agreement for this build, with the acceptance run standing in as the end-to-end proof. None of these requires reworking what exists; each lands on a seam left open for it.

## Slide 24 — What to remember

**Visual:** Three large statements stacked vertically, then a closing line inviting a live walkthrough.

**Narration:** Three takeaways. First: separate what wants to be different — five small write models enforcing invariants, fourteen read models shaped for their queries, connected by a broker. Second: make eventual consistency a feature — version everything, guard every write, expose the 202-then-converge contract to users instead of hiding it. Third: build for duplicates and replay from day one — outbox, inbox, and version guards turn the scariest operations, like replaying history into live consumers, into routine admin actions. The whole system is one docker compose up away — the best next step is a live walkthrough: schedule a release in Studio, watch the three verification lanes settle, and see the Insights release center update. Thank you. The full transcript of this deck accompanies it as a markdown file.
