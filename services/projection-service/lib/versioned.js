// Version-guarded projection helpers (spec1 §2.7 — event ordering & stale-event protection).
// Snapshot payloads mean a newer aggregate version fully supersedes older ones, so applying
// any strictly-newer event is safe and gap-tolerant; gaps are still recorded for observability.

/**
 * Apply a snapshot to a whole document keyed by aggregate id.
 * Guard: only update when stored projectionVersion < incoming. Returns 'applied'|'stale'.
 */
async function applyVersioned({ coll, id, incomingVersion, doc, failures, logger, messageId, messageType }) {
  const existing = await coll.findOne({ _id: id }, { projection: { projectionVersion: 1 } });
  const stored = existing ? existing.projectionVersion || 0 : 0;

  if (incomingVersion <= stored) {
    logger.info('Duplicate/stale event ignored', { coll: coll.collectionName, id, incomingVersion, stored, type: messageType });
    return 'stale';
  }
  if (incomingVersion > stored + 1) {
    await failures.insertOne({
      kind: 'PROJECTION_GAP', collection: coll.collectionName, aggregateId: id,
      expectedVersion: stored + 1, receivedVersion: incomingVersion, messageId,
      at: new Date().toISOString(),
    });
    logger.warn('Projection gap recorded (snapshot applied anyway)', {
      coll: coll.collectionName, id, expected: stored + 1, received: incomingVersion,
    });
  }

  try {
    await coll.updateOne(
      { _id: id, $or: [{ projectionVersion: { $exists: false } }, { projectionVersion: { $lt: incomingVersion } }] },
      { $set: { ...doc, projectionVersion: incomingVersion, lastUpdatedAtUtc: new Date().toISOString() } },
      { upsert: true }
    );
  } catch (err) {
    if (err.code === 11000) {
      logger.info('Concurrent newer projection won; treating as stale', { id, incomingVersion });
      return 'stale';
    }
    throw err;
  }
  return 'applied';
}

/**
 * Apply a snapshot to a guarded SUB-part of a shared document (cross-context views such
 * as anime_detail_view). Each source aggregate owns its own version guard at `guardPath`
 * so streams from different contexts can't go stale against each other.
 */
async function applySubVersioned({ coll, id, guardPath, incomingVersion, set, logger, messageType }) {
  const filter = {
    _id: id,
    $or: [{ [guardPath]: { $exists: false } }, { [guardPath]: { $lt: incomingVersion } }],
  };
  try {
    const res = await coll.updateOne(
      filter,
      { $set: { ...set, [guardPath]: incomingVersion, lastUpdatedAtUtc: new Date().toISOString() } },
      { upsert: true }
    );
    if (res.matchedCount === 0 && res.upsertedCount === 0) {
      logger.info('Duplicate/stale sub-event ignored', { coll: coll.collectionName, id, guardPath, incomingVersion, type: messageType });
      return 'stale';
    }
    return 'applied';
  } catch (err) {
    if (err.code === 11000) {
      logger.info('Concurrent newer sub-projection won; treating as stale', { id, guardPath, incomingVersion });
      return 'stale';
    }
    throw err;
  }
}

module.exports = { applyVersioned, applySubVersioned };
