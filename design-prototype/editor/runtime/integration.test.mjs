import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { request } from "node:http";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import pg from "pg";
import { WebSocket } from "ws";
import { editorServer } from "../server.mjs";
import { updateSnapshot, rankStories } from "../stream.js";
import { topics } from "../../content.js";
import { sqliteStore } from "./sqlite.mjs";
import { postgresStore } from "./postgres.mjs";
import { migrate } from "./migrate.mjs";
import { connect, diagnostics } from "./services.mjs";
import { startWorker } from "./mail.mjs";
import { startRelay } from "./relay.mjs";
import { startGateway } from "./gateway.mjs";

const origin = "https://mts.test";
const host = "mts.test";
const secret = () => randomBytes(32).toString("hex");
async function until(predicate, description) {
  for (let i = 0; i < 100; i++) {
    if (await predicate()) return;
    await sleep(50);
  }
  assert.fail(description);
}
async function listen(server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return server.address().port;
}

function client(port) {
  const jar = {};
  const cookies = () => Object.entries(jar).map(([k, v]) => k + "=" + v).join("; ");
  async function send(path, data, expected = 200, key = randomUUID()) {
    const headers = { host, origin, cookie: cookies(), "idempotency-key": key, "content-type": "application/json" };
    if (Buffer.isBuffer(data)) Object.assign(headers, { "content-type": "application/pdf", "x-document-name": "rules.pdf" });
    const req = request({ host: "127.0.0.1", port, path, headers, method: data ? "POST" : "GET" });
    req.end(Buffer.isBuffer(data) ? data : data && JSON.stringify(data));
    const [response] = await once(req, "response");
    const chunks = [];
    for await (const chunk of response) chunks.push(chunk);
    for (const value of response.headers["set-cookie"] ?? []) {
      const [k, v] = value.split(";")[0].split("=");
      jar[k] = v;
    }
    assert.equal(response.statusCode, expected, path + " expected " + expected + " received " + response.statusCode);
    if (response.headers["content-type"] === "application/pdf") return Buffer.concat(chunks);
    return JSON.parse(Buffer.concat(chunks).toString());
  }
  return { send, cookies, state: () => send("/local/state", {}) };
}

async function subscribe(port, visitor, stream, route = "local", from = origin) {
  const socket = new WebSocket("ws://127.0.0.1:" + port + "/" + route + "/ws?" + new URLSearchParams(stream),
    { headers: { host, cookie: visitor.cookies() }, origin: from });
  const messages = [];
  socket.on("message", (bytes) => messages.push(JSON.parse(bytes)));
  await once(socket, "open");
  await until(() => messages.length, "WS initial batch");
  return { socket, messages, events: () => messages.flatMap(m => m.events ?? []) };
}

test("SQLite → PostgreSQL, очередь, авторизация, публикация, replay и отзыв", { timeout: 45000 }, async (t) => {
  const password = process.env.MTS_TEST_PASSWORD;
  assert.ok(password, "Запускать только через deploy/runtime/test.yaml");
  const owner = new pg.Pool({ database: "mts_test", host: "testdb", user: "postgres", password, max: 2 });
  const appPassword = secret(), key = secret(), editorPassword = secret();
  const dir = mkdtempSync(join(tmpdir(), "mts-import-"));
  const cleanups = [() => owner.end(), () => rmSync(dir, { recursive: true })];
  t.after(async () => { for (const stop of cleanups.reverse()) await stop(); });
  const source = sqliteStore(dir, origin, editorPassword);
  const bytes = randomBytes(1024);
  const pdf = Buffer.from("%PDF-1.7\n% test\n%%EOF");
  await source.transaction(false, async ({ insert, run }) => {
    run("INSERT INTO site_documents(kind,name,file) VALUES(?,?,?)", "consent", "consent.pdf", pdf);
    run("INSERT INTO participant_cities(email,city) VALUES(?,?)", "first@mts.ru", 1);
    insert({ kind: "cards", status: "pending", author: "fixture", file: bytes, mime: "image/jpeg" });
  });
  source.close();
  const sqlitePath = join(dir, "radio.sqlite");
  const { imported } = await migrate(owner, { appPassword, sqlitePath });
  assert.equal(imported.entries, 1);
  await assert.rejects(migrate(owner, { appPassword, sqlitePath }));
  await migrate(owner, { appPassword });
  const url = "postgresql://mts_app:" + appPassword + "@testdb/mts_test";
  const deps = await connect("api", url, "redis://testredis");
  cleanups.push(() => deps.close());
  const { pool, redis } = deps;
  await assert.rejects(pool.query("CREATE TABLE forbidden (id int)"), { code: "42501" });
  assert.deepEqual((await pool.query("SELECT file FROM entries")).rows[0].file, bytes);
  const store = postgresStore({ ...deps, key });
  await assert.rejects(store.transaction(false, async (db) => {
    await db.emit("public", { type: "rollback" });
    await db.run("INSERT INTO blocks VALUES(?)", "rollback");
    throw Error("rollback");
  }));
  assert.equal((await pool.query("SELECT 1 FROM blocks")).rowCount, 0);
  assert.equal((await pool.query("SELECT 1 FROM event_outbox")).rowCount, 0);
  t.diagnostic("Проверены байты вложения, повторная миграция, запрет DDL и откат записи с outbox");
  const api = editorServer(null, { publicOrigin: origin, sendParticipantCode: true, store, metrics: deps.metrics });
  const port = await listen(api);
  cleanups.push(() => api.close());
  const admin = client(port), a = client(port), other = client(port), guest = client(port);
  await admin.send("/admin/api/login", { password: editorPassword });
  assert.deepEqual(await guest.send("/documents/consent.pdf"), pdf);
  await guest.send("/admin/api/documents/rules", pdf, 401);
  const codes = new Map();
  const worker = await startWorker({ ...deps, key, send: async (email, code) => codes.set(email, code) });
  cleanups.push(() => worker.close());
  async function login(person, email, city) {
    await person.state();
    const job = await person.send("/local/account-code", { email, first: "Тест", last: "Автор", company: "МТС", city }, 202);
    await until(() => codes.has(email), "mock mail");
    await until(async () => (await person.send("/local/mail-status", { job: job.job })).status === "sent", "mail status");
    await guest.state();
    await guest.send("/local/mail-status", { job: job.job }, 404);
    await person.send("/local/account-verify", { code: "000000" }, 401);
    const code = codes.get(email);
    const { member } = await person.send("/local/account-verify", { code });
    assert.equal(member.verified, true);
    await person.send("/local/account-verify", { code }, 401);
  }
  await login(a, "first@mts.ru");
  await login(other, "second@mts.ru", 0);
  assert.equal((await a.state()).member.city, 1);
  assert.equal((await other.state()).member.cityName, "Москва");
  const cityKey = randomUUID();
  await a.send("/local/profile-city", { city: 0 }, 200, cityKey);
  await a.send("/local/profile-city", { city: 1 }, 409, cityKey);
  assert.equal((await a.state()).member.city, 0);
  assert.equal((await pool.query("SELECT 1 FROM mail_jobs WHERE payload IS NOT NULL")).rowCount, 0);
  const gateway = await startGateway({ ...deps, origin, accounts: true });
  const wsPort = await listen(gateway.server);
  cleanups.push(() => gateway.close());
  // Suppress Pub/Sub to prove that delivery survives the loss of a Redis wakeup.
  const relay = await startRelay({ ...deps, redis: { status: "offline" } });
  cleanups.push(() => relay.close());
  await relay.tick();
  const initial = (await a.state()).stream;
  await assert.rejects(subscribe(wsPort, a, initial, "local", "https://unrelated.invalid"), /403/);
  await assert.rejects(subscribe(wsPort, other, initial), /403/);
  const first = await subscribe(wsPort, a, initial);
  const spectator = await subscribe(wsPort, guest, (await guest.state()).stream);
  const second = await subscribe(wsPort, other, (await other.state()).stream);
  const studio = await subscribe(wsPort, admin, (await admin.send("/admin/api/state")).stream, "admin");
  const chat = { kind: "chat", text: "Сообщение для проверки" };
  const id = randomUUID();
  const post = () => a.send("/local/entry", chat, 200, id);
  const results = await Promise.all([post(), post()]);
  assert.equal(results[0].id, results[1].id);
  assert.equal(results[0].id, 2);
  await a.send("/local/entry", { ...chat, text: "Другой текст" }, 409, id);
  await until(() => studio.events().some(e => e.type === "update"), "editor notification");
  assert.equal((await pool.query("SELECT 1 FROM entries WHERE kind='chat'")).rowCount, 1);
  await until(() => second.events().some(e => e.type === "chat"), "chat delivery without redis");
  assert.equal((await other.state()).chat[0].id, results[0].id);
  assert.equal(second.events().find(e => e.type === "chat").mine, false);
  assert.equal(first.events().find(e => e.type === "chat").mine, true);
  assert.equal(spectator.events().some(e => e.type === "chat"), false);
  assert.doesNotMatch(JSON.stringify(second.messages), /@mts|_author|_reader|Автор/);
  const cursor = second.messages.at(-1).cursor;
  second.socket.close();
  await once(second.socket, "close");
  await admin.send("/admin/api/message", { name: "Студия", text: "Пропущенное" });
  await relay.tick();
  const next = await subscribe(wsPort, other, { ...(await other.state()).stream, cursor });
  assert.deepEqual(next.events().filter(e => e.type === "chat").map(e => e.text), ["Пропущенное"]);
  assert.equal(next.events().find(e => e.type === "chat").name, "Модератор");
  await admin.send("/admin/api/edit", { id: results[0].id, action: "status", status: "rejected", rev: 0 });
  await until(() => next.events().some(e => e.type === "hideChat" && e.id === results[0].id), "chat deletion");
  assert.ok(!(await a.state()).chat.some(item => item.id === results[0].id));
  await admin.send("/admin/api/edit", { id: results[0].id, action: "block", blocked: true, rev: 1 });
  await until(() => first.events().some(e => e.type === "chatBlocked" && e.blocked), "chat block");
  await a.send("/local/entry", chat, 403);
  const invalid = await subscribe(wsPort, other, { ...(await other.state()).stream, cursor: 999999 });
  assert.equal(invalid.messages[0].type, "reset");
  const answer = { kind: "answers", text: "Тест", round: 8 };
  await a.send("/local/entry", answer);
  await a.send("/local/entry", answer, 422);
  await until(() => first.events().some(e => e.type === "mine"), "personal event");
  assert.equal(next.events().some(e => e.type === "mine"), false);
  const story = await a.send("/local/entry", { kind: "stories", category: topics[0],
    text: "Команда помогла завершить большой проект в срок." });
  await admin.send("/admin/api/edit", { id: story.id, action: "status", status: "approved", rev: 0 });
  assert.equal((await a.state()).mine.find(row => row.id === story.id).consent, false);
  await admin.send("/admin/api/edit", { id: story.id, action: "selected", rev: 1 }, 422);
  await other.send("/local/story-like", { story: story.id, liked: true });
  await until(() => next.events().some(e => e.type === "likes"), "story rating");
  assert.equal(next.events().find(e => e.type === "likes").liked, true);
  assert.equal(first.events().find(e => e.type === "likes").liked, undefined);
  assert.equal((await other.state()).stories[0][2], 1);
  assert.equal((await a.state()).stories[0][5], false);
  await until(() => spectator.events().some(e => e.type === "story"), "public story");
  assert.equal(spectator.events().find(e => e.type === "story").byline, (await guest.state()).stories[0][0]);
  const before = await other.state();
  updateSnapshot(before, [{ type: "hideStory", id: story.id }]);
  assert.equal(before.stories.length, 0);
  updateSnapshot(before, [spectator.events().find(e => e.type === "story")]);
  assert.equal(before.stories[0][5], true);
  const pdfKey = randomUUID();
  await admin.send("/admin/api/documents/rules", pdf, 200, pdfKey);
  await admin.send("/admin/api/documents/rules", pdf, 200, pdfKey);
  assert.equal((await pool.query("SELECT 1 FROM log WHERE action='document-rules'")).rowCount, 1);
  await until(() => spectator.events().some(e => e.type === "documents" && e.documents.includes("rules")), "PDF");
  assert.deepEqual(await guest.send("/documents/rules.pdf"), pdf);
  const changed = await admin.send("/admin/api/rows?ids=" + story.id);
  assert.equal(changed.rows[0].rev, 1);
  assert.equal(changed.rows[0].storyRank, 1);
  assert.equal(changed.rows[0].likes, 1);
  await pool.query("INSERT INTO entries(kind,author,status,data) SELECT 'cards','fixture','pending','{}' FROM generate_series(1,250)");
  const newer = await pool.query("INSERT INTO entries(kind,author,status,data) SELECT kind,author,status,data FROM entries WHERE id=$1 RETURNING id", [story.id]);
  await pool.query("INSERT INTO story_likes(story,author) VALUES($1,'another')", [newer.rows[0].id]);
  const page = await admin.send("/admin/api/state");
  assert.equal(page.rows.length, 250);
  assert.equal(page.rows[0].storyRank, 1);
  const tail = await admin.send("/admin/api/state?before=" + page.next);
  assert.equal(tail.rows.find(r => r.id === story.id).storyRank, 2);
  const reordered = rankStories([...page.rows, ...tail.rows].map(row => row.id === story.id ? { ...row, likes: 2 } : row));
  assert.equal(reordered.find(row => row.id === story.id).storyRank, 1);
  assert.equal(reordered[0].storyRank, 2);
  assert.ok(tail.rows.every(row => row.id < page.next) && tail.rows.some(row => row.id === 1));
  await a.send("/local/account-logout", {});
  await until(() => first.messages.some(m => m.type === "reset"), "session revoked");
  await assert.rejects(subscribe(wsPort, a, initial), /403/);
  await deps.rate("test", 1, 20000);
  await assert.rejects(deps.rate("test", 1, 20000), { http: 429 });
  assert.equal(await redis.ping(), "PONG");
  const health = diagnostics(deps, "api");
  const base = "http://127.0.0.1:" + await listen(health);
  cleanups.push(() => health.close());
  assert.equal((await fetch(base + "/health/ready")).status, 200);
  const output = await (await fetch(base + "/metrics")).text();
  assert.match(output, /mts_write_seconds_count/);
  assert.doesNotMatch(output, /@mts|radioMember|radioVisitor/);
});
