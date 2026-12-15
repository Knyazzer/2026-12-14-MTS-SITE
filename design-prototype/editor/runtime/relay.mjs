import { phaseAt } from "../shared.mjs";

export const channel = "mts:outbox";
const batch = 256;
const retention = 65536;

// The counter and its rows become visible together. A delayed transaction with a
// smaller insertion id will still get a delivery sequence in a later batch.
async function assign(pool) {
  const db = await pool.connect();
  try {
    await db.query("BEGIN");
    const { rows: [state] } = await db.query(`
      SELECT r.cursor, r.floor, r.phase, s.data
      FROM runtime_state r JOIN settings s ON s.id=r.id
      WHERE r.id=1 FOR UPDATE OF r SKIP LOCKED`);
    if (!state) {
      await db.query("ROLLBACK");
      return null;
    }
    const phase = phaseAt(JSON.parse(state.data));
    if (phase !== state.phase) {
      await db.query("INSERT INTO event_outbox(audience,payload,created) VALUES('public',$1,$2)",
        [{ type: "phase", phase }, Date.now()]);
    }
    const { rows } = await db.query(`
      WITH pending AS (
        SELECT id FROM event_outbox WHERE seq IS NULL ORDER BY id LIMIT $1
      ), numbered AS (
        SELECT id, $2::bigint + row_number() OVER (ORDER BY id) AS n FROM pending
      )
      UPDATE event_outbox e SET seq=numbered.n FROM numbered
      WHERE e.id=numbered.id RETURNING e.created`, [batch, state.cursor]);
    const cursor = Number(state.cursor) + rows.length;
    if (rows.length) {
      const floor = Math.max(Number(state.floor), cursor - retention);
      await db.query("UPDATE runtime_state SET cursor=$1, floor=$2, phase=$3 WHERE id=1",
        [cursor, floor, phase]);
      if (floor > Number(state.floor)) {
        await db.query("DELETE FROM event_outbox WHERE seq > $1 AND seq <= $2", [state.floor, floor]);
      }
    }
    await db.query("COMMIT");
    return { cursor, rows };
  } catch (error) {
    await db.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    db.release();
  }
}

export async function startRelay({ pool, redis, metrics }) {
  let active, stopped = false;
  async function drain() {
    // Limit a turn even when writers never stop.
    for (let i = 0; i < 16 && !stopped; i++) {
      const result = await assign(pool);
      if (!result?.rows.length) return;
      const { cursor, rows } = result;
      metrics?.observe("relay_seconds", Math.max(0, Date.now() - Math.min(...rows.map(r => Number(r.created)))) / 1000);
      // Pub/Sub is only a wakeup. A Redis outage must not hold up the DB or delivery.
      if (redis.status === "ready") {
        redis.publish(channel, String(cursor)).catch(() => metrics?.inc("relay_signal_errors"));
      }
      if (rows.length < batch) return;
    }
  }
  function tick() {
    if (!stopped) active ??= drain().finally(() => { active = null; });
    return active;
  }
  const timer = setInterval(() => tick()?.catch(() => metrics?.inc("relay_errors")), 100);
  return {
    tick,
    async close() {
      stopped = true;
      clearInterval(timer);
      await active;
    },
  };
}
