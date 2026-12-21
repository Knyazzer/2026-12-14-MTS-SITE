import assert from "node:assert/strict";
import { once } from "node:events";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import sharp from "sharp";
import { defaults } from "../shared.mjs";
import { editorServer } from "../server.mjs";
import { digest } from "./common.mjs";
import { diagnostics, instrumentation } from "./services.mjs";
import { mergeCardClothing, mergeCardOutpaint, prepareCardOutpaint, removeCardBackdrop } from "./card-image.mjs";
import { cardGenerationInput, cardGenerationPolicy, cardPhotosRemaining, cardWindowOpen } from "./card-generation.mjs";
import { createCardCodexBridge } from "./card-codex.mjs";
import { saveMedia } from "../../download.js";

test("Сброс личного лимита не удаляет платные генерации и не затрагивает другого участника", async () => {
  const sqlite = new DatabaseSync(":memory:");
  try {
    sqlite.exec(`CREATE TABLE events(author TEXT, name TEXT, value TEXT, created INTEGER);
      CREATE TABLE card_generation_jobs(author TEXT, admin_test BOOLEAN, charge TEXT, created INTEGER)`);
    const insert = sqlite.prepare("INSERT INTO card_generation_jobs VALUES(?,?,?,?)");
    for (let i = 0; i < 5; i++) insert.run("first", 0, "spent", i + 1);
    insert.run("second", 0, "uncertain", 5);
    insert.run("first", 1, "spent", 6);
    const db = { get: (sql, ...args) => sqlite.prepare(sql).get(...args) };
    assert.equal(await cardPhotosRemaining(db, "first"), 0);
    assert.equal(await cardPhotosRemaining(db, "second"), 4);
    sqlite.prepare("INSERT INTO events VALUES(?,?,?,?)").run("first", "cardLimitReset", "", 6);
    assert.equal(await cardPhotosRemaining(db, "first"), 5);
    assert.equal(await cardPhotosRemaining(db, "second"), 4);
    insert.run("first", 0, "spent", 7);
    assert.equal(await cardPhotosRemaining(db, "first"), 4);
    assert.equal(sqlite.prepare("SELECT count(*) AS n FROM card_generation_jobs WHERE NOT admin_test AND charge<>'none'").get().n, 7);
  } finally { sqlite.close(); }
});

test("Codex открывается по расписанию шестого окошка даже с прежними нулевыми настройками", () => {
  const env = { MTS_CARD_PROVIDER: "codex", MTS_CARD_GENERATION_ENABLED: "0", MTS_CARD_GENERATION_LIMIT: "0" };
  assert.deepEqual(cardGenerationPolicy(env, true), { enabled: true, limit: null });
  assert.deepEqual(cardGenerationPolicy({ ...env, MTS_CARD_GENERATION_LIMIT: "50" }, true), { enabled: true, limit: 50 });
  assert.equal(cardGenerationPolicy(env, false).enabled, false);
  assert.equal(cardGenerationPolicy({ ...env, MTS_CARD_PROVIDER: "ideogram" }, true).enabled, false);
  const config = { start: "2026-12-01", date: "2026-12-08", time: "12:00" };
  assert.equal(cardWindowOpen(config, Date.parse("2026-12-05T23:59:59+03:00")), false);
  assert.equal(cardWindowOpen(config, Date.parse("2026-12-06T00:00:00+03:00")), true);
  assert.equal(cardWindowOpen(config, Date.parse("2026-12-08T16:00:00+03:00")), false);
});

test("Склейка использует цвет новой одежды на полупрозрачном крае и закрывает мелкий разрыв", async () => {
  const width = 32, height = 32;
  const photo = Buffer.alloc(width * height * 4);
  const edited = Buffer.alloc(photo.length);
  const mask = Buffer.alloc(width * height);
  for (let i = 0; i < mask.length; i++) {
    const column = i % width;
    photo.set([180, 191, 207, column === 0 ? 0 : column === 1 ? 128 : 255], i * 4);
    edited.set([160, 14, 29, column === 1 ? 100 : 255], i * 4);
    mask[i] = column < 16 ? 0 : 255;
  }
  const missing = 8 * width + 7;
  edited[missing * 4 + 3] = 0;
  const png = (data, channels) => sharp(data, { raw: { width, height, channels } }).png().toBuffer();
  const source = { photo: await png(photo, 4), mask: await png(mask, 1) };
  const result = await sharp(await mergeCardClothing(source, await png(edited, 4))).raw().toBuffer();
  assert.equal(result[3], 0);
  assert.deepEqual([...result.subarray(4, 8)], [160, 14, 29, 128]);
  assert.deepEqual([...result.subarray(missing * 4, missing * 4 + 4)], [160, 14, 29, 255]);
  assert.deepEqual([...result.subarray(16 * 4, 17 * 4)], [180, 191, 207, 255]);
  // Transparent repair pixels can remove background only within the returned region.
  edited[(17 * 4) + 3] = 0;
  edited[(19 * 4) + 3] = 0;
  const trimmed = await sharp(await mergeCardClothing(source, await png(edited, 4), [500, 0, 563, 1000])).raw().toBuffer();
  assert.equal(trimmed[17 * 4 + 3], 0);
  assert.equal(trimmed[19 * 4 + 3], 255);
  for (let i = 0; i < mask.length; i++) if (i % width < 10) edited[i * 4 + 3] = 0;
  await assert.rejects(mergeCardClothing(source, await png(edited, 4)), { code: "CARD_MASK_MISMATCH" });
});

test("Склейка исправляет смещение, игнорирует одиночный артефакт и сохраняет лицо", async () => {
  const width = 64, height = 64;
  const photo = Buffer.alloc(width * height * 4), edited = Buffer.alloc(photo.length), mask = Buffer.alloc(width * height, 255);
  const withSpeck = Buffer.alloc(photo.length);
  withSpeck.set([160, 14, 29, 255], 0);
  for (let y = 10; y < 50; y++) for (let x = 10; x < 40; x++) {
    const i = y * width + x;
    photo.set([180, 191, 207, 255], i * 4);
    edited.set([160, 14, 29, 255], (i + 12) * 4);
    withSpeck.set([160, 14, 29, 255], i * 4);
    if (y >= 26) mask[i] = 0;
  }
  const png = (data, channels) => sharp(data, { raw: { width, height, channels } }).png().toBuffer();
  const source = { photo: await png(photo, 4), mask: await png(mask, 1) };
  for (const candidate of [edited, withSpeck]) {
    const result = await sharp(await mergeCardClothing(source, await png(candidate, 4))).raw().toBuffer();
    const pixel = (x, y) => [...result.subarray((y * width + x) * 4, (y * width + x) * 4 + 4)];
    assert.deepEqual(pixel(15, 20), [180, 191, 207, 255]);
    assert.deepEqual(pixel(15, 35), [160, 14, 29, 255]);
    assert.deepEqual(pixel(0, 0), [0, 0, 0, 0]);
    assert.deepEqual(pixel(45, 35), [0, 0, 0, 0]);
  }
});

test("Белая подложка исчезает, а светлые детали внутри силуэта и прозрачность кадра сохраняются", async () => {
  const width = 32, height = 32;
  const data = Buffer.alloc(width * height * 4, 255);
  const at = (x, y) => (y * width + x) * 4;
  const png = () => sharp(data, { raw: { width, height, channels: 4 } }).png().toBuffer();
  for (let y = 8; y < 24; y++) for (let x = 8; x < 24; x++) data.set([80, 46, 35, 255], at(x, y));
  data.set([255, 255, 255, 255], at(12, 12));
  data.set([230, 227, 225, 255], at(7, 12));
  const result = await sharp(await removeCardBackdrop(await png())).raw().toBuffer();
  const pixel = (x, y) => [...result.subarray(at(x, y), at(x, y) + 4)];
  assert.equal(pixel(0, 0)[3], 0);
  assert.deepEqual(pixel(12, 12), [255, 255, 255, 255]);
  assert.deepEqual(pixel(8, 12), [80, 46, 35, 255]);
  assert.ok(pixel(7, 12)[0] < 225 && pixel(7, 12)[3] > 0 && pixel(7, 12)[3] < 255);
  for (let x = 0; x < width; x++) data[at(x, 0) + 3] = 0;
  const transparent = await sharp(await removeCardBackdrop(await png())).raw().toBuffer();
  assert.deepEqual(transparent, data);
  data.fill(255);
  await assert.rejects(removeCardBackdrop(await png()), { code: "CARD_BACKDROP_INVALID" });
});

test("Для Codex пакет содержит целое фото без маски, прежний режим требует оба файла", async () => {
  const png = await sharp({ create: { width: 32, height: 32, channels: 3, background: "#638acd" } }).png().toBuffer();
  const photo = "data:image/png;base64," + png.toString("base64");
  assert.throws(() => cardGenerationInput({ photo, consent: true }), { http: 422 });
  assert.throws(() => cardGenerationInput({ photo }, true), { http: 422 });
  const body = cardGenerationInput({ photo, consent: true }, true);
  assert.equal(body.readUInt32BE(0), png.length);
  assert.deepEqual(body.subarray(4), png);
  const legacy = cardGenerationInput({ photo, mask: photo, consent: true }, true);
  assert.deepEqual(legacy.subarray(4), Buffer.concat([png, png]));
});

test("На мост передаётся уменьшенный предпросмотр, правка и расход проверки учитываются отдельно", async (t) => {
  const jobId = "32654d18-267f-409b-b4bd-4eddf023284f";
  const trimRegion = [440, 380, 510, 650];
  const picture = (color, width = 48, height = width) =>
    sharp({ create: { width, height, channels: 4, background: color } }).png().toBuffer();
  const original = await picture("#232a3d", 960, 720);
  const candidate = await picture("#756a55");
  const corrected = await picture("#9d193a");
  const start = [], reviews = [], composites = [];
  let state = { id: jobId, state: "candidate", review: 1, attempt: 1 };
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const tail = new URL(url).pathname.split("/jobs/" + jobId)[1];
    if (!tail && options.method === "POST") {
      start.push(options.headers["X-MTS-Card-Review"]);
      return Response.json({ id: jobId }, { status: 202 });
    }
    if (!tail) return Response.json(state);
    if (tail === "/candidate/" + state.attempt) {
      return new Response(new Uint8Array(candidate), { headers: { "content-length": String(candidate.length) } });
    }
    assert.equal(tail, "/review/" + state.attempt);
    const current = state.attempt;
    const { data, info } = await sharp(options.body).raw().toBuffer({ resolveWithObject: true });
    assert.equal(info.channels, 3);
    if (current === 1) assert.deepEqual([info.width, info.height], [640, 480]);
    reviews.push([...data.subarray(0, 3)]);
    state = current === 1 ? { ...state, attempt: 2, trimRegion } : {
      ...state, state: "ready", tokens: 119, attempts: 2,
      qualityOutcome: "repaired", qualityReason: null, reviewMs: 1200, reviewTokens: 15,
    };
    return Response.json(state, { status: 202 });
  });
  const bridge = createCardCodexBridge("a".repeat(64));
  const receipts = [], usage = [], quality = [];
  const result = await bridge.render({ photo: original, mask: original }, {
    jobId, record: id => receipts.push(id), recordTokens: value => usage.push(value),
    report: (step, outcome, details) => { if (step === "quality_review") quality.push({ outcome, ...details }); },
    compose: async (bytes, region) => {
      assert.deepEqual(bytes, candidate);
      composites.push(region);
      return region ? corrected : original;
    },
  });
  assert.deepEqual(start, ["1"]);
  assert.deepEqual(receipts, [jobId]);
  assert.deepEqual(composites, [undefined, trimRegion]);
  assert.deepEqual(reviews, [[35, 42, 61], [157, 25, 58]]);
  assert.deepEqual(result, { image: corrected, composed: true });
  assert.deepEqual(quality, [{ outcome: "repaired", reason: null, attempt: 2, attempts: 2, durationMs: 1200, tokens: 15 }]);
  assert.equal(usage.at(-1), 119);
});

test("Сбой передачи на проверку оставляет собранный портрет доступным", async (t) => {
  const jobId = "32654d18-267f-409b-b4bd-4eddf023284f";
  const png = await sharp({ create: { width: 48, height: 48, channels: 4, background: "#99374b" } }).png().toBuffer();
  t.mock.method(globalThis, "fetch", async (url) => {
    const tail = new URL(url).pathname.split("/jobs/" + jobId)[1];
    if (!tail) return Response.json({ id: jobId, state: "candidate", review: 1, attempt: 1 });
    if (tail === "/candidate/1") return new Response(new Uint8Array(png), { headers: { "content-length": String(png.length) } });
    assert.equal(tail, "/review/1");
    return new Response(null, { status: 422 });
  });
  const quality = [];
  const result = await createCardCodexBridge("a".repeat(64)).render(null, {
    jobId, providerId: jobId, compose: async () => png,
    report: (step, outcome, details) => { if (step === "quality_review") quality.push({ outcome, ...details }); },
  });
  assert.deepEqual(result, { image: png, composed: true });
  assert.deepEqual(quality, [{ outcome: "fallback", reason: "quality_check_unavailable", attempt: 1, attempts: 1 }]);
});

test("Дорисовка срезов сохраняет каждый пиксель готового портрета и переживает повторное чтение", async (t) => {
  const width = 134, height = 156;
  const pixels = Buffer.alloc(width * height * 4);
  const sweater = [131, 30, 52, 255], face = [183, 142, 108, 255];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const offset = (y * width + x) * 4;
      if (x >= 13 && x <= 119 && y >= 65 && y <= 145) pixels.set(sweater, offset);
      if (((x - 66) / 22) ** 2 + ((y - 38) / 32) ** 2 < 1) pixels.set(face, offset);
    }
  }
  const original = await sharp(pixels, { raw: { width, height, channels: 4 } }).png().toBuffer();
  const frame = await prepareCardOutpaint(original);
  assert.equal(frame.cuts.length, 2);
  const { data: edited, info } = await sharp(frame.preview).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  assert.equal(info.width, frame.size);
  for (const cut of frame.cuts) {
    for (let y = cut.top; y < cut.bottom; y++) {
      const count = 2 + Math.floor(12 * Math.sqrt(1 - ((2 * y - cut.top - cut.bottom) / (cut.bottom - cut.top)) ** 2));
      for (let d = 1; d <= count; d++) {
        edited.set(sweater, ((frame.y + y) * frame.size + frame.x + cut.x + d * cut.direction) * 4);
      }
    }
  }
  // The model's changes to the face in the second pass must never be copied.
  edited.set([41, 12, 8, 255], ((frame.y + 38) * frame.size + frame.x + 66) * 4);
  const candidate = await sharp(edited, { raw: info }).png().toBuffer();
  const shifted = await sharp(candidate)
    .extract({ left: 0, top: 0, width: frame.size - 24, height: frame.size })
    .extend({ left: 24, top: 0, right: 0, bottom: 0, background: "#ffffff" }).png().toBuffer();
  assert.equal(await mergeCardOutpaint(frame, shifted), null);
  const headOnly = await sharp(original).extract({ left: 40, top: 0, width: 52, height: 61 }).png().toBuffer();
  assert.equal(await prepareCardOutpaint(headOnly), null);

  const jobId = "32654d18-267f-409b-b4bd-4eddf023284f";
  let state = { id: jobId, state: "candidate", attempt: 1, review: 1, outpaint: true };
  let published, enabled = true;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const tail = new URL(url).pathname.split("/jobs/" + jobId)[1];
    if (!tail && options.method === "POST") {
      assert.equal(options.headers["X-MTS-Card-Outpaint"], enabled ? "1" : undefined);
    } else if (tail === "/review/1") {
      assert.equal(options.headers["X-MTS-Card-Outpaint"], enabled ? "1" : undefined);
      if (enabled) {
        assert.deepEqual(options.body, frame.preview);
        state = { ...state, attempt: 2, repairReason: "framing" };
      } else {
        state = { ...state, state: "ready", attempt: 1, qualityOutcome: "passed" };
      }
    } else if (tail === "/review/2") {
      assert.equal(options.headers["X-MTS-Mask-Mismatch"], undefined);
      assert.equal(options.headers["X-MTS-Card-Outpaint"], undefined);
      published = options.body;
      state = { ...state, state: "ready", composed: true, attempts: 2, qualityOutcome: "repaired" };
    } else if (tail) {
      const image = tail === "/candidate/1" ? original : tail === "/candidate/2" ? candidate : published;
      return new Response(new Uint8Array(image), { headers: { "content-length": String(image.length) } });
    }
    return Response.json(state);
  });
  const bridge = createCardCodexBridge("a".repeat(64));
  const result = await bridge.render({ photo: original }, { jobId, record() {}, compose: removeCardBackdrop });
  assert.deepEqual(result, { image: published, composed: true });
  const { data, info: dimensions } = await sharp(published).raw().toBuffer({ resolveWithObject: true });
  assert.deepEqual([dimensions.width, dimensions.height], [frame.outputWidth, height]);
  let newPixels = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < dimensions.width; x++) {
      const offset = (y * dimensions.width + x) * 4;
      const oldX = x - frame.leftPad;
      const old = (y * width + oldX) * 4;
      if (oldX >= 0 && oldX < width && pixels[old + 3]) {
        assert.deepEqual(data.subarray(offset, offset + 4), pixels.subarray(old, old + 4));
      } else if (data[offset + 3]) {
        assert.ok(y >= 65 && y <= 145 && (oldX < 13 || oldX > 119));
        newPixels++;
      }
    }
  }
  assert.ok(newPixels > 1000);
  const resumed = await bridge.render(null, {
    jobId, providerId: jobId, compose: async () => assert.fail("Готовый портрет не нужно собирать повторно"),
  });
  assert.deepEqual(resumed, result);
  enabled = false;
  state = { id: jobId, state: "candidate", attempt: 1, review: 1, outpaint: true };
  const withoutOutpaint = await bridge.render({ photo: original }, {
    jobId, record() {}, compose: removeCardBackdrop, allowOutpaint: false,
  });
  assert.deepEqual(withoutOutpaint, { image: await removeCardBackdrop(original), composed: true });
});

test("Метрики открыток отделяют очередь админов от участников и показывают состояние моста", async (t) => {
  let available = true;
  const metrics = instrumentation("card-worker");
  const pool = { waitingCount: 0, totalCount: 1, async query(sql, [now]) {
    assert.match(sql, /card_generation_jobs/);
    return { rows: [{ admin_test: true, queued: 2, deferred: 1, processing: 1, queued_at: now - 54000 }] };
  } };
  const cardBridge = { async call(path) {
    assert.equal(path, "/capacity");
    if (!available) throw Error("offline");
    return { ok: true, async json() { return { slots: 3, running: 1, memory_bytes: 190000000, memory_limit_bytes: 350000000 }; } };
  } };
  const server = diagnostics({ pool, metrics, redis: { status: "ready" } }, "card-worker",
    { cardConcurrency: 2, cardBridge }).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const url = "http://127.0.0.1:" + server.address().port + "/metrics";
  const response = await fetch(url);
  assert.equal(response.status, 200);
  const text = await response.text();
  const sample = (body, name, labels = {}) => {
    const line = body.split("\n").find((entry) => entry.startsWith(name + "{") &&
      Object.entries(labels).every(([key, value]) => entry.includes(key + '="' + value + '"')));
    assert.ok(line, "Missing " + name);
    return Number(line.slice(line.lastIndexOf(" ") + 1));
  };
  assert.equal(sample(text, "mts_card_queue_jobs", { state: "queued", audience: "admin" }), 2);
  assert.equal(sample(text, "mts_card_queue_jobs", { state: "queued", audience: "participant" }), 0);
  assert.equal(sample(text, "mts_card_queue_oldest_seconds", { state: "queued", audience: "admin" }), 54);
  assert.equal(sample(text, "mts_card_effective_slots"), 2);
  assert.equal(sample(text, "mts_card_bridge_running"), 1);
  assert.equal(sample(text, "mts_card_bridge_memory_limit_bytes"), 350000000);
  available = false;
  const offline = await (await fetch(url)).text();
  assert.equal(sample(offline, "mts_card_bridge_up"), 0);
  assert.equal(sample(offline, "mts_card_effective_slots"), 0);
});

test("Личная открытка доступна после нового запроса состояния только ее владельцу", async (t) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec(`
    CREATE TABLE settings(id INTEGER, data TEXT);
    CREATE TABLE runtime_state(id INTEGER, cursor INTEGER);
    CREATE TABLE participant_sessions(hash TEXT, profile TEXT, expires INTEGER);
    CREATE TABLE participant_accounts(email TEXT);
    CREATE TABLE participant_admins(email TEXT, granted_by TEXT);
    CREATE TABLE participant_cities(email TEXT, city INTEGER);
    CREATE TABLE site_documents(kind TEXT);
    CREATE TABLE blocks(author TEXT);
    CREATE TABLE story_likes(story INTEGER, author TEXT);
    CREATE TABLE entries(id INTEGER, kind TEXT, author TEXT, status TEXT, data TEXT, file BLOB, mime TEXT);
    CREATE TABLE events(author TEXT, name TEXT, value TEXT, created INTEGER);
    CREATE TABLE map_votes(author TEXT,city INTEGER,region INTEGER,fx INTEGER);
    INSERT INTO runtime_state VALUES (1,0);
  `);
  db.prepare("INSERT INTO settings VALUES (1,?)").run(JSON.stringify({ ...defaults, domains: "mts.ru" }));
  const tokens = { owner: "b".repeat(64), other: "c".repeat(64), expired: "d".repeat(64) };
  for (const [login, token] of Object.entries(tokens)) {
    const email = login + "@mts.ru";
    db.prepare("INSERT INTO participant_accounts VALUES (?)").run(email);
    db.prepare("INSERT INTO participant_sessions VALUES (?,?,?)").run(digest(token),
      JSON.stringify({ email, verified: true }),
      login === "expired" ? Date.now() - 60000 : Date.now() + 60000);
  }
  const jpeg = Buffer.alloc(20, 0xff);
  jpeg[1] = 0xd8;
  const add = db.prepare("INSERT INTO entries VALUES (?,?,?,'pending',?,?,?)");
  add.run(1, "cards", digest("participant/owner@mts.ru"), '{"created":1000}', jpeg, "image/jpeg");
  add.run(2, "cards", digest("participant/owner@mts.ru"), '{"created":2000}', null, null);
  add.run(3, "greetings", digest("participant/owner@mts.ru"), "{}", jpeg, "image/jpeg");
  db.prepare("UPDATE entries SET file=zeroblob(30*1024*1024), mime='audio/wav' WHERE id=3").run();
  const counters = [];
  const server = editorServer("", {
    sendParticipantMail() { assert.fail("Mail must not be sent"); },
    store: { transaction: (_read, fn) => fn({
      get: (sql, ...args) => db.prepare(sql).get(...args),
      all: (sql, ...args) => db.prepare(sql).all(...args),
      sampleExpr: () => "1=1",
      lock() {}, rate() {}, forUpdate: "",
      insert: ({ kind, author, status, file = null, mime = null, ...fields }) =>
        Number(db.prepare("INSERT INTO entries VALUES (NULL,?,?,?,?,?,?)")
          .run(kind, author, status, JSON.stringify(fields), file, mime).lastInsertRowid),
    }) },
    metrics: { inc: (name) => counters.push(name), observe() {} },
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const origin = "http://127.0.0.1:" + server.address().port;
  const get = (path, member, method = "GET") => fetch(origin + path, {
    method, headers: member ? { cookie: "radioMember=" + tokens[member] } : {},
  });
  const state = await (await get("/local/state", "owner")).json();
  assert.deepEqual(state.mine.filter((item) => item.kind === "cards").map((item) => [item.id, item.hasMedia]),
    [[2, false], [1, true]]);
  assert.ok(state.mine.every((item) => !("file" in item) && !("media" in item)));
  const response = await get("/local/media/1", "owner");
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(response.headers.get("content-type"), "image/jpeg");
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), jpeg);
  const head = await get("/local/media/1", "owner", "HEAD");
  assert.equal(head.status, 200);
  assert.equal(await head.text(), "");
  for (const login of [undefined, "expired"]) assert.equal((await get("/local/media/1", login)).status, 401);
  assert.equal((await get("/local/media/1", "other")).status, 404);
  assert.equal((await get("/local/media/2", "owner")).status, 404);
  assert.equal((await get("/local/media/3", "owner")).status, 404);
  const submit = (body) => fetch(origin + "/local/entry", {
    method: "POST",
    headers: { origin, "content-type": "application/json",
      cookie: `radioMember=${tokens.owner}; radioVisitor=` + "a".repeat(64) },
    body: JSON.stringify(body),
  });
  const base = { kind: "greetings", text: "С Новым годом", to: "Команде МТС" };
  const wav = Buffer.alloc(20);
  wav.write("RIFF", 0);
  wav.write("WAVE", 8);
  const capped = await submit({ ...base, media: "data:audio/wav;base64," + wav.toString("base64") });
  assert.equal(capped.status, 409);
  assert.match((await capped.json()).error, /текстовый привет/);
  assert.equal((await submit(base)).status, 200);
  const invalid = await submit({ kind: "cards", text: "Открытка", media: "data:image/jpeg;base64,AAAA" });
  assert.equal(invalid.status, 422);
  assert.ok(counters.includes("media_card_download_ok"));
  assert.ok(counters.includes("media_card_download_http_404"));
  assert.ok(counters.includes("media_greeting_upload_http_409"));
  assert.ok(counters.includes("media_card_upload_http_422"));
});

test("Скачивание сообщает об истекшей сессии, отсутствии файла и сбое соединения", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 401 }));
  await assert.rejects(saveMedia("/local/media/1", "Открытка.jpg"), /Войдите снова/);
  fetch.mock.mockImplementation(async () => new Response(null, { status: 404 }));
  await assert.rejects(saveMedia("/local/media/1", "Открытка.jpg"), /Файл недоступен/);
  fetch.mock.mockImplementation(async () => { throw new TypeError("fetch failed"); });
  await assert.rejects(saveMedia("/local/media/1", "Открытка.jpg"), /Проверьте соединение/);
});
