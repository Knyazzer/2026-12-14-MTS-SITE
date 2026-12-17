import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";

// Only identifiers from this list can reach SQL. Reject unexpected columns rather
// than silently dropping data from a different revision of the SQLite schema.
const required = {
  admin: "id,login,salt,hash",
  sessions: "hash,expires",
  participant_codes: "visitor,code,profile,expires,attempts",
  participant_sessions: "hash,profile,expires",
  answer_rounds: "round,correct,draw",
  entries: "id,kind,author,status,data,rev,file,mime",
  story_likes: "story,author",
  blocks: "author",
  events: "author,name,value,created",
  settings: "id,data,rev",
  log: "at,action,target",
};
// Optional tables preserve compatibility with older SQLite snapshots.
const tables = { ...required, participant_cities: "email,city", site_documents: "kind,name,file",
  participant_accounts: "email,profile,password_salt,password_hash,consent_version,consent_at",
  participant_auth_actions: "hash,email,purpose,data,expires", participant_admins: "email,granted_by",
  map_votes: "author,city,region,fx" };
const newerColumns = { site_documents: "revision", participant_accounts: "registered_at", map_votes: "created" };

function fingerprint(values) {
  const hash = createHash("sha256");
  for (const value of values) {
    // pg returns bigint as a string and SQLite returns a number for Unix milliseconds.
    if (value === null) hash.update("null;");
    else if (value instanceof Uint8Array) hash.update("file:" + value.length + ":").update(value);
    else hash.update("v:" + Buffer.byteLength(String(value)) + ":").update(String(value));
  }
  return hash.digest("hex");
}

async function copyTable(client, source, table, columnList) {
  const columns = columnList.split(",");
  const actual = source.prepare("PRAGMA table_xinfo(" + table + ")").all().map((r) => r.name);
  if (actual.includes(newerColumns[table])) {
    columns.push(newerColumns[table]);
    columnList = columns.join(",");
  }
  if (actual.sort().join(",") !== columns.slice().sort().join(",")) {
    throw Error("Несовместимые столбцы SQLite в " + table);
  }
  let total = 0;
  let batch = [];
  let size = 0;
  async function flush() {
    if (!batch.length) return;
    const params = [];
    const rows = batch.map((row) => "(" + row.map((field) => "$" + params.push(field)).join(",") + ")");
    const result = await client.query({
      text: `INSERT INTO ${table} (${columnList}) VALUES ${rows.join(",")} RETURNING ${columnList}`,
      rowMode: "array",
      values: params,
    });
    // Compare every cell including the original ID, the full file and duplicate audit rows.
    const expected = batch.map(fingerprint).sort();
    const written = result.rows.map(fingerprint).sort();
    if (result.rowCount !== batch.length || expected.some((value, i) => value !== written[i])) {
      throw Error("Данные после переноса отличаются в " + table);
    }
    total += batch.length;
    batch = [];
    size = 0;
  }
  const query = source.prepare(`SELECT ${columnList} FROM ${table}`);
  for (const row of query.iterate()) {
    const fields = columns.map((col) => row[col]);
    for (const value of fields) size += typeof value === "string" ? Buffer.byteLength(value) : value?.byteLength ?? 8;
    batch.push(fields);
    if (batch.length === 200 || size >= 4 * 1024 * 1024) await flush();
  }
  await flush();
  const result = await client.query("SELECT count(*) AS n FROM " + table);
  if (Number(result.rows[0].n) !== total) throw Error("Ошибка сверки количества записей " + table);
  return total;
}

// The migration owns the PostgreSQL transaction. Only import into a fresh, isolated target.
export async function importSqlite(client, sqlitePath) {
  const source = new DatabaseSync(sqlitePath, { readOnly: true });
  try {
    source.exec("PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; BEGIN");
    if (source.prepare("PRAGMA quick_check").get().quick_check !== "ok"
        || source.prepare("PRAGMA foreign_key_check").get()) throw Error("Проверка копии SQLite не пройдена");
    const names = source.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT GLOB 'sqlite_*'")
      .all().map((row) => row.name);
    if (Object.keys(required).some((name) => !names.includes(name)) || names.some((name) => !Object.hasOwn(tables, name))) {
      throw Error("Набор таблиц SQLite отличается от ожидаемого");
    }
    await client.query(`
      DO $check$
      DECLARE t text; occupied boolean;
      BEGIN
        FOR t IN SELECT tablename FROM pg_tables WHERE schemaname='public'
          AND tablename NOT IN ('schema_migrations','runtime_state')
        LOOP
          EXECUTE format('LOCK TABLE public.%I IN ACCESS EXCLUSIVE MODE', t);
          EXECUTE format('SELECT EXISTS (SELECT FROM public.%I)', t) INTO occupied;
          IF occupied THEN RAISE EXCEPTION 'Non-empty import target'; END IF;
        END LOOP;
        LOCK TABLE runtime_state IN ACCESS EXCLUSIVE MODE;
        IF NOT EXISTS (SELECT FROM runtime_state WHERE id=1 AND cursor=0 AND floor=0 AND phase IS NULL)
          THEN RAISE EXCEPTION 'Runtime already initialized'; END IF;
      END; $check$`);
    const counts = {};
    for (const [table, columns] of Object.entries(tables)) {
      if (names.includes(table)) counts[table] = await copyTable(client, source, table, columns);
    }
    await client.query(`INSERT INTO participant_accounts(email,profile)
      SELECT DISTINCT ON (lower(profile::jsonb->>'email')) lower(profile::jsonb->>'email'),profile
      FROM participant_sessions
      WHERE profile::jsonb->>'verified'='true' AND profile::jsonb->>'email' LIKE '%@%'
      ORDER BY lower(profile::jsonb->>'email'),expires DESC,hash
      ON CONFLICT(email) DO NOTHING`);
    await client.query("UPDATE site_documents SET revision=encode(sha256(file),'hex') WHERE revision=''");
    if (counts.settings !== 1) throw Error("Нет единственной записи настроек");
    const next = source.prepare("SELECT COALESCE(max(id),0)+1 AS n FROM entries").get().n;
    if (!Number.isSafeInteger(next) || next < 1 || next > 2147483647) throw Error("Недопустимый ID заявки");
    // ALTER SEQUENCE rolls back with this transaction, unlike setval().
    await client.query("ALTER SEQUENCE entries_id_seq RESTART WITH " + next);
    const { rows: [sequence] } = await client.query("SELECT last_value,is_called FROM entries_id_seq");
    if (Number(sequence.last_value) !== next || sequence.is_called) throw Error("Ошибка последовательности ID");
    return counts;
  } finally {
    source.close();
  }
}
