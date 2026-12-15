import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import pg from "pg";
import { defaults } from "../shared.mjs";
import { credential } from "./common.mjs";

async function applySql(client) {
  const directory = new URL("./migrations/", import.meta.url);
  const files = (await readdir(directory)).filter((file) => file.endsWith(".sql")).sort();
  await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
    name text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now()
  )`);
  const { rows } = await client.query("SELECT name,checksum FROM schema_migrations ORDER BY name");
  if (!files.length || rows.length > files.length) throw Error("Нет полного набора миграций");
  for (const [index, file] of files.entries()) {
    if (!/^\d{3}([-_][a-z0-9_-]+)?\.sql$/.test(file) || Number(file.slice(0, 3)) !== index + 1) {
      throw Error("Нарушена нумерация миграций");
    }
    const sql = (await readFile(new URL(file, directory), "utf8")).replaceAll("\r\n", "\n");
    const checksum = createHash("sha256").update(sql).digest("hex");
    if (rows[index]) {
      if (rows[index].name !== file || rows[index].checksum !== checksum) throw Error("Миграция изменена " + file);
      continue;
    }
    await client.query(sql);
    await client.query("INSERT INTO schema_migrations(name,checksum) VALUES($1,$2)", [file, checksum]);
  }
  return files.at(-1);
}

async function provisionRole(client, appPassword) {
  const { rowCount } = await client.query("SELECT 1 FROM pg_roles WHERE rolname='mts_app'");
  if (!rowCount) {
    if (!appPassword) throw Error("Для создания роли требуется MTS_APP_PASSWORD");
    // Use a bound parameter and a transaction-local value. Never interpolate passwords in client SQL.
    await client.query("SELECT set_config('mts.new_password',$1,true)", [appPassword]);
    await client.query(`
      DO $setup$
      BEGIN
        EXECUTE format('CREATE ROLE mts_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION PASSWORD %L',
                       current_setting('mts.new_password'));
        PERFORM set_config('mts.new_password','',true);
      END;
      $setup$`);
  }
  const role = await client.query(`SELECT 1 FROM pg_roles r WHERE rolname='mts_app' AND rolcanlogin
    AND NOT (rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls)
    AND NOT EXISTS (SELECT 1 FROM pg_auth_members WHERE member=r.oid)
    AND NOT has_database_privilege('mts_app',current_database(),'CREATE')
    AND current_user <> 'mts_app'`);
  if (!role.rowCount) throw Error("Проверьте разделение ролей приложения и мигратора");
}

async function bootstrap(client, editorPassword) {
  const { rows: [state] } = await client.query(
    "SELECT EXISTS(SELECT FROM admin) AS admin, EXISTS(SELECT FROM settings) AS settings",
  );
  if (state.admin && state.settings) return;
  if (state.admin || state.settings) throw Error("Неполное начальное состояние приложения");
  if (!editorPassword) throw Error("Для первого запуска требуется MTS_EDITOR_PASSWORD");
  const [salt, hash] = credential(editorPassword);
  await client.query("INSERT INTO admin(id,login,salt,hash) VALUES(1,'editor',$1,$2)", [salt, hash]);
  await client.query("INSERT INTO settings(id,data) VALUES(1,$1)", [JSON.stringify(defaults)]);
}

// Run as the owner of the dedicated application database. The runtime has DML access only.
export async function migrate(pool, { appPassword, editorPassword, sqlitePath } = {}) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL lock_timeout='20s'");
    await client.query("SET LOCAL search_path=public");
    await client.query("SELECT pg_advisory_xact_lock(5137001, 1)");
    await provisionRole(client, appPassword);
    await client.query("REVOKE CREATE ON SCHEMA public FROM PUBLIC, mts_app");
    const version = await applySql(client);
    let imported;
    if (sqlitePath !== undefined) {
      if (!sqlitePath) throw Error("Требуется путь к копии SQLite");
      const { importSqlite } = await import("./import.mjs");
      imported = await importSqlite(client, sqlitePath);
    } else {
      await bootstrap(client, editorPassword);
    }
    await client.query(`
      GRANT USAGE ON SCHEMA public TO mts_app;
      GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO mts_app;
      GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO mts_app;
      REVOKE ALL ON schema_migrations FROM PUBLIC, mts_app;
    `);
    const privilege = await client.query(`SELECT 1 WHERE has_schema_privilege('mts_app','public','CREATE')
      OR has_table_privilege('mts_app','schema_migrations','UPDATE')
      OR EXISTS (SELECT 1 FROM pg_tables WHERE schemaname='public' AND tableowner='mts_app')`);
    if (privilege.rowCount) throw Error("Проверьте полномочия роли приложения");
    await client.query("COMMIT");
    return { version, imported };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

async function main() {
  const { values } = parseArgs({ options: { import: { type: "string" } } });
  const connectionString = process.env.MTS_MIGRATION_URL;
  if (!connectionString) throw Error("Нет MTS_MIGRATION_URL");
  const pool = new pg.Pool({ connectionString, max: 1, connectionTimeoutMillis: 10000 });
  try {
    console.log(JSON.stringify(await migrate(pool, {
      appPassword: process.env.MTS_APP_PASSWORD,
      editorPassword: process.env.MTS_EDITOR_PASSWORD,
      sqlitePath: values.import,
    })));
  } finally {
    await pool.end();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    // Driver errors can include SQL parameters and source records.
    console.error("Миграция не завершена", error.code ?? "Проверьте настройки и входные данные");
    process.exitCode = 1;
  });
}
