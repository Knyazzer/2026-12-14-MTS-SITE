// Single-user local preview. The server runtime uses PostgreSQL.
import { DatabaseSync } from "node:sqlite";
import { mkdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { examples } from "../fixtures.mjs";
import { defaults } from "../shared.mjs";
import { check, credential } from "./common.mjs";

export function sqliteStore(folder, publicOrigin, editorPassword) {
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  check((statSync(folder).mode & 0o077) === 0, "Нужна личная папка для базы");
  const db = new DatabaseSync(join(folder, "radio.sqlite"));
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=2000;
 CREATE TABLE IF NOT EXISTS admin(id INTEGER PRIMARY KEY CHECK(id=1), login TEXT NOT NULL,salt TEXT NOT NULL,hash BLOB NOT NULL);
 CREATE TABLE IF NOT EXISTS sessions(hash TEXT PRIMARY KEY, expires INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS participant_codes(visitor TEXT PRIMARY KEY, code TEXT NOT NULL, profile TEXT NOT NULL, expires INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0);
 CREATE TABLE IF NOT EXISTS participant_sessions(hash TEXT PRIMARY KEY, profile TEXT NOT NULL, expires INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS participant_cities(email TEXT PRIMARY KEY, city INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS site_documents(kind TEXT PRIMARY KEY, name TEXT NOT NULL, file BLOB NOT NULL);
 CREATE TABLE IF NOT EXISTS answer_rounds(round INTEGER PRIMARY KEY, correct TEXT NOT NULL, draw TEXT);
 CREATE TABLE IF NOT EXISTS entries(id INTEGER PRIMARY KEY,kind TEXT,author TEXT,status TEXT,data TEXT,rev INTEGER DEFAULT 0,file BLOB,mime TEXT);
 CREATE INDEX IF NOT EXISTS owner ON entries(author,kind);
 CREATE TABLE IF NOT EXISTS story_likes(story INTEGER NOT NULL REFERENCES entries(id) ON DELETE CASCADE,author TEXT NOT NULL,PRIMARY KEY(story,author));
 CREATE TABLE IF NOT EXISTS blocks(author TEXT PRIMARY KEY);
 CREATE TABLE IF NOT EXISTS events(author TEXT, name TEXT, value TEXT, created INTEGER);
 CREATE TABLE IF NOT EXISTS settings(id INTEGER PRIMARY KEY, data TEXT,rev INTEGER DEFAULT 0);
 CREATE TABLE IF NOT EXISTS log(at INTEGER, action TEXT, target INTEGER);`);
  const run = (q, ...a) => db.prepare(q).run(...a),
    get = (q, ...a) => db.prepare(q).get(...a),
    all = (q, ...a) => db.prepare(q).all(...a);
  const insert = ({ kind, author, status, file = null, mime = null, ...data }) =>
    Number(
      run(
        "INSERT INTO entries(kind,author,status,data,file,mime) VALUES(?,?,?,?,?,?)",
        kind,
        author,
        status,
        JSON.stringify(data),
        file,
        mime,
      ).lastInsertRowid,
    );
  if (!get("SELECT id FROM admin")) {
    try {
      check(editorPassword, "Для первого запуска задайте MTS_EDITOR_PASSWORD");
      run("INSERT OR IGNORE INTO admin VALUES(1,?,?,?)", "editor", ...credential(editorPassword));
    } catch (error) {
      db.close();
      throw error;
    }
  }
  if (!get("SELECT id FROM settings")) {
    db.exec("BEGIN IMMEDIATE");
    run("INSERT INTO settings(id,data) VALUES(1,?)", JSON.stringify(defaults));
    if (!publicOrigin) examples(insert);
    db.exec("COMMIT");
  }
  const limits = new Map();
  function rate(key, max, interval) {
    const now = Date.now();
    if (!limits.has(key) || limits.get(key).end <= now) limits.set(key, { end: now + interval, hits: 0 });
    check(++limits.get(key).hits <= max, "Слишком много попыток. Попробуйте позже", 429);
  }
  let tail = Promise.resolve();
  return {
    close: () => db.close(),
    ready: () => get("SELECT id FROM settings WHERE id=1"),
    transaction(_read, fn) {
      // A single SQLite connection may never interleave two async handlers.
      const result = tail.then(async () => {
        db.exec("BEGIN IMMEDIATE");
        try {
          const value = await fn({
            get, run, all, insert, rate, lock: () => {}, forget: (key) => limits.delete(key),
            sampleExpr: (column) => "COALESCE(json_extract(" + column + ",'$.sample'),0)=0",
            roundExpr: "json_extract(data,'$.round')",
            forUpdate: "",
          });
          db.exec("COMMIT");
          return value;
        } catch (error) {
          db.exec("ROLLBACK");
          throw error;
        }
      });
      tail = result.catch(() => {});
      return result;
    },
  };
}
