import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { createServer, request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { gunzipSync } from "node:zlib";
import { publicDelivery } from "./editor/delivery.mjs";
import { command } from "./editor/stream.js";
import { exportCdn } from "./export-cdn.mjs";

const read = (file) => readFileSync(new URL("./dist/" + file, import.meta.url));
const { files, critical } = JSON.parse(read("manifest.json"));
const audio = Object.keys(files).filter((file) => files[file].type.startsWith("audio/"));

test("Добавление города отправляет ключ повтора и сохраняет его при потере ответа", async (t) => {
  const attempts = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    attempts.push({ url, key: options.headers["Idempotency-Key"], body: options.body });
    if (attempts.length === 1) throw new TypeError("Connection lost");
    return new Response('{"ok":true}');
  });
  const body = { name: "Алматы", country: "Казахстан", version: 1 };
  const response = await command("/admin/api/foreign-city", body);
  assert.equal(response.status, 200);
  assert.equal(attempts.length, 2);
  assert.match(attempts[0].key, /^[a-f0-9-]{36}$/);
  assert.equal(attempts[0].body, JSON.stringify(body));
  assert.deepEqual(attempts[0], attempts[1]);
});

test("Публичная сборка содержит файлы по SHA-256 и укладывается в бюджет старта", () => {
  for (const [file, { size, gzip }] of Object.entries(files)) {
    const bytes = read(file);
    assert.equal(bytes.length, size);
    if (file.startsWith("assets/")) {
      assert.match(file, /^assets\/[a-f0-9]{64}\.[a-z0-9]+$/);
      assert.equal(createHash("sha256").update(bytes).digest("hex"), file.slice(7, 71));
    }
    if (gzip) {
      const encoded = read(file + ".gz");
      assert.equal(encoded.length, gzip);
      assert.deepEqual(gunzipSync(encoded), bytes);
    }
  }
  assert.equal(audio.length, 50);
  assert.ok(audio.every((file) => !critical.includes(file)));
  const size = critical.reduce((sum, file) => sum + (files[file].gzip ?? files[file].size), 0);
  for (const shell of ["index.html", "email.html"]) {
    assert.ok(files[shell].gzip <= 50 * 1024);
    assert.ok(files[shell].gzip + size <= 360 * 1024);
    const html = read(shell).toString();
    assert.doesNotMatch(html, /base64,|<iframe|<audio|<video|radioVisitor|radioMember/);
    assert.equal(html.includes('name="radio-accounts" content="email"'), shell === "email.html");
    for (const [, file] of html.matchAll(/(?:src|href)="\/(assets\/[^"]+)"/g)) {
      assert.ok(critical.includes(file), file);
    }
  }
  const js = read(critical.find((key) => key.endsWith(".js"))).toString();
  assert.doesNotMatch(js, /data:(?:audio|image|font)\/[^;]+;base64,[A-Za-z0-9+/]{1024}/);
  for (const file of audio) assert.ok(js.includes("/" + file));
});

test("Экспорт CDN выбирает единственный вариант HTML и отделяет служебный список прогрева", (t) => {
  const tmp = mkdtempSync(join(tmpdir(), "radio-export-"));
  t.after(() => rmSync(tmp, { recursive: true }));
  assert.throws(() => exportCdn("", tmp));
  for (const mode of ["preview", "email"]) {
    const folder = exportCdn(mode, tmp);
    const web = join(folder, "public");
    assert.deepEqual(readdirSync(web).sort(), ["assets", "index.html", "index.html.gz"]);
    assert.deepEqual(readFileSync(join(web, "index.html")), read(mode === "email" ? "email.html" : "index.html"));
    const prewarm = readFileSync(join(folder, "prewarm.txt"), "utf8").trim().split("\n");
    assert.deepEqual(prewarm, ["/", ...critical.map((file) => "/" + file)]);
    for (const file of Object.keys(files).filter((f) => f.startsWith("assets/"))) {
      assert.deepEqual(readFileSync(join(web, file)), read(file));
    }
  }
});

async function serve(t, login = false) {
  const deliver = publicDelivery(login);
  const server = createServer((req, res) => {
    res.setHeader("Cache-Control", "no-store");
    deliver(req, res, req.url);
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  return (path, headers = {}, method = "GET") => new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port: server.address().port, method, path, headers }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.once("error", reject);
      res.once("end", () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.once("error", reject);
    req.end();
  });
}

test("HTML общий для всех сессий, правильные gzip, HEAD, ETag и ограничение путей", async (t) => {
  const get = await serve(t);
  const email = await serve(t, true);
  const home = await get("/");
  const withCookie = await get("/", { cookie: "radioMember=fixture" });
  assert.deepEqual(home.body, withCookie.body);
  assert.deepEqual(home.body, read("index.html"));
  assert.deepEqual((await email("/")).body, read("email.html"));
  assert.equal(withCookie.headers["set-cookie"], undefined);
  assert.equal(home.headers.vary, "Accept-Encoding");
  assert.match(home.headers["cache-control"], /s-maxage=60/);
  const etag = { "if-none-match": home.headers.etag };
  assert.equal((await get("/", etag)).status, 304);
  assert.equal((await email("/", etag)).status, 200);
  const file = critical.find((key) => key.endsWith(".js"));
  const encoded = await get("/" + file, { "accept-encoding": "br, gzip" });
  assert.deepEqual(gunzipSync(encoded.body), read(file));
  assert.equal(encoded.headers["content-encoding"], "gzip");
  assert.match(encoded.headers["cache-control"], /max-age=31536000, immutable/);
  const head = await get("/" + file, { "accept-encoding": "gzip;q=0, *" }, "HEAD");
  assert.equal(head.body.length, 0);
  assert.equal(head.headers["content-encoding"], undefined);
  assert.equal(Number(head.headers["content-length"]), files[file].size);
  assert.notEqual(head.headers.etag, encoded.headers.etag);
  for (const invalid of ["/assets/../index.html", "/assets/%2e%2e/editor/server.mjs", "/assets/unknown", "/" + file + ".gz", "/manifest.json"]) {
    const response = await get(invalid);
    assert.equal(response.status, 404);
    assert.equal(response.headers["cache-control"], "no-store");
  }
});

test("Аудиозаписи поддерживают перемотку и проверку диапазона", async (t) => {
  const get = await serve(t);
  for (const file of [audio.find((f) => f.endsWith(".mp3")), audio.find((f) => f.endsWith(".wav"))]) {
    const bytes = read(file);
    const range = (range) => get("/" + file, { range });
    const clip = await range("bytes=10-23");
    assert.equal(clip.status, 206);
    assert.equal(clip.headers["accept-ranges"], "bytes");
    assert.equal(clip.headers["content-range"], "bytes 10-23/" + bytes.length);
    assert.deepEqual(clip.body, bytes.subarray(10, 24));
    assert.deepEqual((await range("bytes=-12")).body, bytes.subarray(-12));
    assert.deepEqual((await range("bytes=" + (bytes.length - 7) + "-")).body, bytes.subarray(-7));
    const invalid = await range("bytes=" + bytes.length + "-");
    assert.equal(invalid.status, 416);
    assert.equal(invalid.headers["cache-control"], "no-store");
    assert.equal(invalid.headers["content-range"], "bytes */" + bytes.length);
  }
});
