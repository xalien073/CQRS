// Command-service kit: the atomic commit transaction + HTTP handler wrapper used by
// every write-side service (spec1 §2.3). Infrastructure only — domain behavior stays
// in each service's pure aggregate module.

const { v4: uuidv4 } = require('uuid');
const { ROUTING_KEYS } = require('./topology');
const { ConcurrencyError } = require('./errors');

/**
 * @param db          better-sqlite3 database (openWriteDatabase)
 * @param logger      winston logger
 * @param aggregateType e.g. 'AnimeTitle'
 * @param idOf        (state) => aggregateId
 * @param insertState (state, nowUtc) => void          — create path
 * @param updateState (state, previousVersion, nowUtc) => changesCount — optimistic update
 * @param loadState   (id) => state | null
 */
function buildCommandKit({ db, logger, aggregateType, idOf, insertState, updateState, loadState }) {
  /**
   * One atomic transaction: aggregate state + domain event + outbox message(s) +
   * idempotency record. `extraOutbox` rows let a commit also enqueue integration
   * commands (e.g. saga verification requests): {messageType, routingKey, exchange,
   * aggregateId, aggregateVersion, payload}.
   */
  function commit({ state, eventType, previousVersion, idempotencyKey, correlationId, commandId, extraOutbox = [] }) {
    const now = new Date().toISOString();
    const payload = JSON.stringify(state);
    const aggregateId = idOf(state);

    const tx = db.transaction(() => {
      if (previousVersion === null) {
        insertState(state, now);
      } else {
        const changes = updateState(state, previousVersion, now);
        if (changes === 0) throw new ConcurrencyError(`Concurrent modification of ${aggregateId}`);
      }

      db.prepare(
        `INSERT INTO domain_events (aggregate_id, aggregate_type, version, event_type, payload, occurred_at_utc)
         VALUES (?, ?, ?, ?, ?, ?)`
      ).run(aggregateId, aggregateType, state.version, eventType, payload, now);

      const insertOutbox = db.prepare(
        `INSERT INTO outbox_messages
           (message_id, aggregate_id, aggregate_type, aggregate_version, message_type, routing_key,
            exchange, payload, correlation_id, causation_id, occurred_at_utc, created_at_utc, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING')`
      );

      insertOutbox.run(
        uuidv4(), aggregateId, aggregateType, state.version, eventType,
        ROUTING_KEYS[eventType], null, payload, correlationId, commandId, now, now
      );

      for (const x of extraOutbox) {
        insertOutbox.run(
          uuidv4(), x.aggregateId || aggregateId, x.aggregateType || aggregateType,
          x.aggregateVersion != null ? x.aggregateVersion : state.version,
          x.messageType, x.routingKey, x.exchange || null,
          JSON.stringify(x.payload), correlationId, commandId, now, now
        );
      }

      const response = { commandId, aggregateId, aggregateVersion: state.version, status: 'ACCEPTED', correlationId };
      if (idempotencyKey) {
        db.prepare(
          `INSERT INTO processed_commands (idempotency_key, aggregate_id, response_json, created_at_utc)
           VALUES (?, ?, ?, ?)`
        ).run(idempotencyKey, aggregateId, JSON.stringify(response), now);
      }
      return response;
    });

    return tx();
  }

  /**
   * HTTP wrapper: idempotency replay, load-with-version, domain run, commit, error map.
   * `run(state, ctx)` returns { state, eventType, extraOutbox? }.
   */
  function handle(req, res, { create = false, id = null, run }) {
    const correlationId = req.get('X-Correlation-Id') || uuidv4();
    const idempotencyKey = req.get('Idempotency-Key') || null;
    const commandId = uuidv4();

    try {
      if (idempotencyKey) {
        const prior = db
          .prepare('SELECT response_json FROM processed_commands WHERE idempotency_key=?')
          .get(idempotencyKey);
        if (prior) return res.status(202).json(JSON.parse(prior.response_json)); // replay, no re-execution
      }

      let previousVersion = null;
      let state = null;
      if (!create) {
        state = loadState(id != null ? id : req.params.id);
        if (!state) return res.status(404).json({ error: `${aggregateType} not found` });
        previousVersion = state.version;
      }

      const { state: nextState, eventType, extraOutbox } = run(state, { correlationId, commandId });
      const response = commit({
        state: nextState, eventType, previousVersion, idempotencyKey, correlationId, commandId,
        extraOutbox: extraOutbox || [],
      });
      logger.info('Command accepted', {
        commandId, correlationId, eventType, aggregateId: response.aggregateId, version: response.aggregateVersion,
      });
      return res.status(202).json(response);
    } catch (err) {
      const httpStatus = err.httpStatus || 500;
      if (httpStatus >= 500) logger.error('Command failed', { err: err.message, stack: err.stack });
      return res.status(httpStatus).json({ error: err.message, type: err.name, correlationId });
    }
  }

  return { commit, handle };
}

module.exports = { buildCommandKit };
