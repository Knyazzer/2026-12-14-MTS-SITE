import { createServer } from "node:http";
import { DatabaseSync } from "node:sqlite";
import { createHash, randomBytes, randomInt, scryptSync, timingSafeEqual } from "node:crypto";
import { readFileSync, mkdirSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join, resolve } from "node:path";
import { homedir } from "node:os";
import nodemailer from "nodemailer";
import cityDirectory from "russia-cities-data/russia-cities.json" with { type: "json" };
import {
  regions, queues, defaults, keyFor, onAir, phaseAt, siteDocuments, documentUrl, maxDocumentBytes,
} from "./shared.mjs";
import { examples } from "./fixtures.mjs";
import { topics } from "../content.js";
import { regionOf } from "../map-geography.mjs";
import { storyTextError } from "../story-text.mjs";
import { answerRounds, eligibleAnswers, answerSnapshot, summarizeDraw } from "./answer-draw.mjs";
import { participantCodeMail, participantMailFonts } from "./participant-code-mail.mjs";
import { publicDelivery } from "./delivery.mjs";
const root = fileURLToPath(new URL(".", import.meta.url));
const token = () => randomBytes(32).toString("hex");
const digest = (s) => createHash("sha256").update(s).digest("hex");
const profileCities = cityDirectory.toSorted((a, b) => b.population - a.population);
const cityName = (city) => city.name.replaceAll("ё", "е").replaceAll("Ё", "Е");
const derive = (secret, salt) =>
  scryptSync(secret, salt, 64, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 });
function check(ok, message = "Проверьте заполненные поля", code = 422) {
  if (!ok) throw Object.assign(new Error(message), { http: code });
}
function string(v, max = 300, min = 0) {
  check(typeof v === "string" && v.length <= max && v.trim().length >= min);
  return v.trim();
}
const list = (v) =>
  v
    .split(/[\n,]/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
function configOf(data) {
  const c = {};
  for (const [k, val] of Object.entries(defaults)) {
    check(typeof data?.[k] === typeof val);
    c[k] =
      typeof val === "boolean"
        ? data[k]
        : string(data[k], ["companies", "allowed", "domains"].includes(k) ? 16000 : 1024);
  }
  for (const v of [c.start, c.date])
    check(
      /^\d{4}-\d\d-\d\d$/.test(v) &&
        Number.isFinite(Date.parse(v)) &&
        new Date(v).toISOString().slice(0, 10) === v,
      "Проверьте даты",
    );
  check(
    Date.parse(c.date) - Date.parse(c.start) >= 7 * 86400000,
    "До эфира нужно оставить семь дней для окошек",
  );
  check(/^([01]\d|2[0-3]):[0-5]\d$/.test(c.time) && ["always", "live", "off"].includes(c.visibility));
  for (const k of ["stream", "video", "ending"])
    if (c[k]) {
      check(URL.canParse(c[k]), "Проверьте ссылку");
      const u = new URL(c[k]);
      check(
        u.protocol === "https:" && !u.username && !u.password,
        "Допустимы только HTTPS-ссылки без логина и пароля",
      );
    }
  check(c.title && c.header, "Заполните заголовки");
  check(
    list(c.domains).every((v) => /^[\p{L}0-9.-]+\.[\p{L}]+$/u.test(v)),
    "Проверьте домены",
  );
  check(
    list(c.allowed).every((v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)),
    "Проверьте отдельные адреса",
  );
  return c;
}
function mediaOf(kind, url) {
  if (!url && kind !== "cards") return {};
  const m =
    typeof url === "string" &&
    url.match(/^data:(image\/jpeg|audio\/(?:mpeg|wav|mp4|webm));base64,([A-Za-z0-9+/]+=*)$/);
  check(m, "Неподдерживаемый файл");
  const file = Buffer.from(m[2], "base64"),
    mime = m[1],
    sig = file.subarray(0, 12);
  check(file.length > 16 && file.length <= 6 * 1024 * 1024, "Проверьте размер файла");
  const valid = {
    "image/jpeg": sig.readUIntBE(0, 3) === 0xffd8ff,
    "audio/wav": sig.toString().startsWith("RIFF") && sig.toString().endsWith("WAVE"),
    "audio/mp4": sig.toString().slice(4, 8) === "ftyp",
    "audio/webm": sig.toString("hex").startsWith("1a45dfa3"),
    "audio/mpeg": sig.toString().startsWith("ID3") || (sig[0] === 255 && (sig[1] & 224) === 224),
  };
  check(
    valid[mime] &&
      ((kind === "cards" && mime === "image/jpeg") || (kind === "greetings" && mime.startsWith("audio/"))),
    "Проверьте формат и размер файла",
  );
  return { file, mime };
}
async function readBody(req, limit) {
  const tooLarge = "Слишком большой файл";
  check(Number(req.headers["content-length"] || 0) <= limit, tooLarge, 413);
  let size = 0;
  const buffers = [];
  for await (const buf of req.iterator({ destroyOnReturn: false })) {
    size += buf.length;
    check(size <= limit, tooLarge, 413);
    buffers.push(buf);
  }
  return Buffer.concat(buffers, size);
}
async function body(req) {
  const bytes = await readBody(req, req.url === "/local/entry" ? 8500000 : 80000);
  let v;
  try {
    v = JSON.parse(bytes.toString());
  } catch {}
  check(v && typeof v === "object" && !Array.isArray(v));
  return v;
}
const documentMime = "application/pdf";
const documentRoutes = Object.fromEntries(
  Object.keys(siteDocuments).map((kind) => [documentUrl(kind), kind]),
);
const documentUploadRoutes = Object.fromEntries(
  Object.keys(siteDocuments).map((kind) => ["/admin/api/documents/" + kind, kind]),
);
const publicFiles = {
  "/admin": ["public/index.html", "text/html; charset=utf-8"],
  "/admin/": ["public/index.html", "text/html; charset=utf-8"],
  "/admin/app.js": ["public/app.js", "text/javascript; charset=utf-8"],
  "/admin/style.css": ["style.css", "text/css; charset=utf-8"],
  "/admin/logo.webp": ["../assets/img/kv/mts-logo.webp", "image/webp"],
  "/admin/text.woff2": ["../assets/fonts/MTSText-Regular.woff2", "font/woff2"],
  "/admin/medium.woff2": ["../assets/fonts/MTSText-Medium.woff2", "font/woff2"],
  "/admin/wide.woff2": ["../assets/fonts/MTSWide-Medium.woff2", "font/woff2"],
};
export function editorServer(folder, { publicOrigin, editorPassword, sendParticipantCode } = {}) {
  if (publicOrigin) {
    const url = new URL(publicOrigin);
    check(url.protocol === "https:" && url.origin === publicOrigin, "Нужен канонический HTTPS-адрес");
  }
  const deliver = publicOrigin && publicDelivery(Boolean(sendParticipantCode));
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  check((statSync(folder).mode & 0o077) === 0, "Нужна личная папка для базы");
  const db = new DatabaseSync(join(folder, "radio.sqlite"));
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=2000;
 CREATE TABLE IF NOT EXISTS admin(id INTEGER PRIMARY KEY CHECK(id=1), login TEXT NOT NULL,salt TEXT NOT NULL,hash BLOB NOT NULL);
 CREATE TABLE IF NOT EXISTS sessions(hash TEXT PRIMARY KEY, expires INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS participant_codes(visitor TEXT PRIMARY KEY, code TEXT NOT NULL, profile TEXT NOT NULL, expires INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0);
 CREATE TABLE IF NOT EXISTS participant_sessions(hash TEXT PRIMARY KEY, profile TEXT NOT NULL, expires INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS participant_cities(email TEXT PRIMARY KEY, city INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS answer_rounds(round INTEGER PRIMARY KEY, correct TEXT NOT NULL, draw TEXT);
 CREATE TABLE IF NOT EXISTS entries(id INTEGER PRIMARY KEY,kind TEXT,author TEXT,status TEXT,data TEXT,rev INTEGER DEFAULT 0,file BLOB,mime TEXT);
 CREATE INDEX IF NOT EXISTS owner ON entries(author,kind);
 CREATE TABLE IF NOT EXISTS story_likes(story INTEGER NOT NULL REFERENCES entries(id) ON DELETE CASCADE,author TEXT NOT NULL,PRIMARY KEY(story,author));
 CREATE TABLE IF NOT EXISTS blocks(author TEXT PRIMARY KEY);
 CREATE TABLE IF NOT EXISTS events(author TEXT, name TEXT, value TEXT, created INTEGER);
 CREATE TABLE IF NOT EXISTS settings(id INTEGER PRIMARY KEY, data TEXT,rev INTEGER DEFAULT 0);
 CREATE TABLE IF NOT EXISTS site_documents(kind TEXT PRIMARY KEY, name TEXT NOT NULL, file BLOB NOT NULL);
 CREATE TABLE IF NOT EXISTS log(at INTEGER, action TEXT, target INTEGER);`);
  const run = (q, ...a) => db.prepare(q).run(...a),
    get = (q, ...a) => db.prepare(q).get(...a),
    all = (q, ...a) => db.prepare(q).all(...a);
  function withProfileCity(member) {
    const saved = get("SELECT city FROM participant_cities WHERE email=?", member.email);
    return saved ? { ...member, city: saved.city, cityName: cityName(profileCities[saved.city]) } : member;
  }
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
  const audit = (event, id = null) => run("INSERT INTO log VALUES(?,?,?)", Date.now(), event, id);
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
  function credential(password) {
    check(
      typeof password === "string" && password.trim().length >= 6 && password.length <= 256,
      "Пароль должен содержать от 6 до 256 знаков",
    );
    const salt = token();
    return [salt, derive(password, salt)];
  }
  const limits = new Map();
  function rate(key, max, interval) {
    const now = Date.now();
    if (!limits.has(key) || limits.get(key).end <= now) limits.set(key, { end: now + interval, hits: 0 });
    check(++limits.get(key).hits <= max, "Слишком много попыток. Попробуйте позже", 429);
  }
  const unpack = (x) => ({
    ...JSON.parse(x.data),
    id: x.id,
    kind: x.kind,
    author: x.author,
    status: x.status,
    rev: x.rev,
    mime: x.mime,
  });
  const server = createServer(async (req, res) => {
    const path = req.url,
      resource = path.split("?", 1)[0],
      post = req.method === "POST",
      origin = publicOrigin || "http://127.0.0.1:" + server.address().port;
    const uploadDocument = post && Object.hasOwn(documentUploadRoutes, path) && documentUploadRoutes[path];
    const send = (content, type = "application/json; charset=utf-8", code = 200) => {
      res.writeHead(code, { "Content-Type": type });
      res.end(req.method === "HEAD" ? undefined : type.startsWith("application/json") ? JSON.stringify(content) : content);
    };
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
    res.setHeader(
      "Content-Security-Policy",
      resource === "/"
        ? "frame-ancestors 'none'; base-uri 'none'"
        : "default-src 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self'",
    );
    try {
      check(req.headers.host === new URL(origin).host, "Запрос не с адреса сайта", 403);
      check(post || req.method === "GET" || req.method === "HEAD", "Метод не поддерживается", 405);
      if (deliver && !post && (resource === "/" || resource.startsWith("/assets/"))) {
        return deliver(req, res, resource);
      }
      if (!post && path === "/healthz") {
        get("SELECT id FROM settings WHERE id=1");
        return send({ ok: true });
      }
      if (!post && Object.hasOwn(participantMailFonts, path)) {
        res.setHeader("Access-Control-Allow-Origin", "*");
        res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
        res.setHeader("Cache-Control", "public, max-age=86400");
        return send(readFileSync(join(root, participantMailFonts[path])), "font/woff2");
      }
      if (!post && Object.hasOwn(publicFiles, path)) {
        let [file, type] = publicFiles[path];
        return send(readFileSync(join(root, file)), type);
      }
      if (!post && Object.hasOwn(documentRoutes, path)) {
        const kind = documentRoutes[path];
        const document = get("SELECT file FROM site_documents WHERE kind=?", kind);
        check(document, "Документ пока не опубликован", 404);
        res.setHeader("Content-Disposition", `inline; filename="${kind}.pdf"`);
        return send(document.file, documentMime);
      }
      if (!post && path === "/") {
        const site = readFileSync(join(root, "../../RadioMTS-design.html"), "utf8")
          .replace("<head>", '<head><meta name="radio-local" content="1">')
          .replace("<head>", sendParticipantCode ? '<head><meta name="radio-accounts" content="email">' : "<head>")
          .replace("connect-src data: blob:", "connect-src 'self' data: blob:")
          .replace("media-src data: blob:", "media-src https: data: blob:")
          .replace("frame-src 'self' https://broadcast.comdi.com", "frame-src 'self' https:");
        return send(site, "text/html; charset=utf-8");
      }
      if (post)
        check(
          req.headers.origin === origin &&
            req.headers["content-type"]?.split(";")[0] === (uploadDocument ? documentMime : "application/json"),
          "Запрос отклонен",
          403,
        );
      const cookie = (k) =>
        req.headers.cookie
          ?.split(/;\s*/)
          .find((x) => x.startsWith(k + "="))
          ?.split("=")[1] || "";
      const setCookie = (k, value, dir, seconds) =>
        res.appendHeader(
          "Set-Cookie",
          k + "=" + value + "; Path=" + dir + "; HttpOnly; SameSite=Strict; Max-Age=" + seconds + (publicOrigin ? "; Secure" : ""),
        );
      const b = post && !uploadDocument ? await body(req) : {};
      const settings = get("SELECT * FROM settings"),
        config = JSON.parse(settings.data);
      if (path.startsWith("/local/")) {
        if (publicOrigin && (path === "/local/check-email" ||
          (path === "/local/entry" && !sendParticipantCode))) {
          return send({ error: "Регистрация и прием заявок пока закрыты" }, undefined, 403);
        }
        const visitor = cookie("radioVisitor");
        const id = /^[a-f0-9]{64}$/.test(visitor) ? visitor : token();
        const visitorHash = digest(id);
        if (id !== visitor) setCookie("radioVisitor", id, "/local", 86400 * 30);
        const memberHash = digest(cookie("radioMember"));
        const account = sendParticipantCode && get(
          "SELECT profile FROM participant_sessions WHERE hash=? AND expires>?", memberHash, Date.now(),
        );
        function allowedParticipantEmail(email) {
          return list(config.domains).includes(email.split("@")[1]) || list(config.allowed).includes(email);
        }
        const savedMember = account ? JSON.parse(account.profile) : null;
        const member = savedMember && allowedParticipantEmail(savedMember.email) ? withProfileCity(savedMember) : null;
        const profile = member?.email ?? string(b.email ?? "anna@example.org", 160, 3).toLowerCase();
        const author = member ? digest("participant/" + profile) : digest("visitor/" + id + "/" + profile);
        const visitorStoryReader = publicOrigin ? digest("story-reader/" + id) : author;
        const storyReader = member ? digest("story-like/" + profile) : visitorStoryReader;
        function validEmail() {
          check(
            /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(profile) &&
              (!config.domains.trim() ||
                list(config.domains).includes(profile.split("@")[1]) ||
                list(config.allowed).includes(profile)),
            "Адрес отсутствует в списке разрешенных",
          );
        }
        const blocked = !!get("SELECT 1 FROM blocks WHERE author=?", author);
        if (post && path === "/local/account-code") {
          check(sendParticipantCode, "Подтверждение почты пока недоступно", 503);
          check(id === visitor, "Обновите страницу участника", 403);
          const email = string(b.email, 160, 3).toLowerCase();
          check(/^[\p{L}\p{N}._%+'-]+@[a-z\d.-]+\.[a-z]{2,}$/iu.test(email), "Проверьте адрес почты");
          check(
            allowedParticipantEmail(email),
            "Адрес отсутствует в списке разрешенных", 403,
          );
          const city = Number.isSafeInteger(b.city) ? profileCities[b.city] : undefined;
          check(b.city === undefined || Boolean(city));
          const info = {
            email, first: string(b.first, 40, 1), last: string(b.last, 40, 1),
            city: b.city ?? null, cityName: city?.name.replaceAll("ё", "е") || "",
            company: string(b.company, 120, 1),
            verified: true,
          };
          rate("account-mail", 100, 60000);
          rate("account-mail/" + email, 1, 60000);
          const code = String(randomInt(100000, 1000000));
          const codeHash = digest(id + "/" + code);
          run("DELETE FROM participant_codes WHERE expires<=?", Date.now());
          run(`INSERT INTO participant_codes(visitor,code,profile,expires) VALUES(?,?,?,?)
            ON CONFLICT(visitor) DO UPDATE SET code=excluded.code,profile=excluded.profile,expires=excluded.expires,attempts=0`,
            visitorHash, codeHash, JSON.stringify(info), Date.now() + 600000);
          try {
            await sendParticipantCode(email, code);
          } catch {
            run("DELETE FROM participant_codes WHERE visitor=? AND code=?", visitorHash, codeHash);
            return send({ error: "Не удалось отправить код. Попробуйте позже." }, undefined, 503);
          }
          return send({ ok: true });
        }
        if (post && path === "/local/account-verify") {
          check(sendParticipantCode && id === visitor, "Подтверждение почты пока недоступно", 403);
          rate("account-verify", 600, 60000);
          const attempt = get("SELECT * FROM participant_codes WHERE visitor=? AND expires>?", visitorHash, Date.now());
          check(attempt && attempt.attempts < 5, "Запросите новый код", 401);
          run("UPDATE participant_codes SET attempts=attempts+1 WHERE visitor=?", visitorHash);
          const code = string(b.code, 6, 6);
          check(timingSafeEqual(Buffer.from(attempt.code), Buffer.from(digest(id + "/" + code))), "Код не подошел", 401);
          const member = JSON.parse(attempt.profile);
          check(allowedParticipantEmail(member.email), "Адрес отсутствует в списке разрешенных", 403);
          run("DELETE FROM participant_codes WHERE visitor=?", visitorHash);
          const secret = token();
          const seconds = 7 * 86400;
          run("DELETE FROM participant_sessions WHERE expires<=? OR hash=?", Date.now(), memberHash);
          run("INSERT INTO participant_sessions VALUES(?,?,?)", digest(secret), attempt.profile, Date.now() + seconds * 1000);
          setCookie("radioMember", secret, "/local", seconds);
          return send({ member: withProfileCity(member) });
        }
        if (post && path === "/local/account-logout") {
          run("DELETE FROM participant_sessions WHERE hash=?", memberHash);
          setCookie("radioMember", "", "/local", 0);
          return send({ ok: true });
        }
        if (post && path === "/local/check-email") {
          validEmail();
          return send({ ok: true });
        }
        if (path === "/local/state") {
          const { domains, allowed, ...visible } = config;
          const canParticipate = !sendParticipantCode || Boolean(member);
          const chat = config.chat && canParticipate
            ? all(
                 "SELECT id,kind,author,status,data FROM entries WHERE kind='chat' AND (status='approved' OR (author=? AND ?=0)) ORDER BY id DESC LIMIT 100",
                 author, Number(Boolean(publicOrigin)),
              )
                .reverse()
                .map(unpack)
                .filter((x) => !x.sample)
                .map((x) => ({
                  id: x.id,
                  text: x.text,
                  host: !!x.host,
                  name: x.host ? x.name : x.name.split(" ")[0],
                  mine: x.author === author,
                  status: x.status,
                  created: x.created,
                }))
            : [];
          const mine = publicOrigin && !member ? [] : all(
            "SELECT id,kind,status,data,author FROM entries WHERE author=? AND kind!='chat' ORDER BY id DESC",
            author,
          )
            .map(unpack)
            .map(({ id, kind, status, text, region, category, round, created, consent }) => ({
              id,
              kind,
              status,
              text,
              region,
              category,
              round,
              created,
              ...(kind === "stories" ? { consent: consent === true } : {}),
            }));
          const stories = all(
            `SELECT e.id,e.data,COUNT(l.author) AS likes,MAX(l.author IN (?,?)) AS liked
              FROM entries e LEFT JOIN story_likes l ON l.story=e.id
              WHERE e.kind='stories' AND e.status='approved'
                AND COALESCE(json_extract(e.data,'$.sample'),0)=0
              GROUP BY e.id ORDER BY likes DESC,e.id DESC`,
            storyReader, visitorStoryReader,
          ).map((row) => {
            const story = unpack(row);
            const byline = [story.name, story.city].filter(Boolean).join(" · ");
            return [byline, story.text, row.likes, story.id, story.category, !!row.liked];
          });
          const documents = all("SELECT kind FROM site_documents").map((row) => row.kind);
          return send({ config: visible, phase: phaseAt(config), chat, blocked, mine, stories, member, documents });
        }
        check(post && id === visitor, "Обновите страницу участника", 403);
        if (path === "/local/profile-city") {
          check(member, "Войдите с подтвержденной почтой", 401);
          check(Number.isSafeInteger(b.city) && profileCities[b.city], "Выберите город из списка");
          rate("profile-city", 30, 60000);
          run("INSERT INTO participant_cities(email,city) VALUES(?,?) ON CONFLICT(email) DO UPDATE SET city=excluded.city",
            member.email, b.city);
          return send({ member: withProfileCity(member) });
        }
        if (sendParticipantCode) check(member, "Войдите с подтвержденной почтой", 401);
        check(!blocked, "Редактор ограничил доступ к отправке", 403);
        if (path === "/local/story-like") {
          rate("story-likes", 1200, 60000);
          if (!publicOrigin) validEmail();
          check(Number.isSafeInteger(b.story) && typeof b.liked === "boolean");
          check(
            get(`SELECT 1 FROM entries WHERE id=? AND kind='stories' AND status='approved'
              AND COALESCE(json_extract(data,'$.sample'),0)=0`, b.story),
            "История недоступна для оценки",
            404,
          );
          if (b.liked) {
            db.exec("BEGIN IMMEDIATE");
            try {
              if (storyReader !== visitorStoryReader)
                run("DELETE FROM story_likes WHERE story=? AND author=?", b.story, visitorStoryReader);
              run("INSERT OR IGNORE INTO story_likes(story,author) VALUES(?,?)", b.story, storyReader);
              db.exec("COMMIT");
            } catch (e) {
              db.exec("ROLLBACK");
              throw e;
            }
          } else {
            run("DELETE FROM story_likes WHERE story=? AND author IN (?,?)", b.story, storyReader, visitorStoryReader);
          }
          return send({ ok: true });
        }
        rate("participant", 200, 60000);
        if (path === "/local/event") {
          check(
            [
              "visit",
              "quiz",
              "forecast",
              "forecastCategory",
              "forecastSave",
              "receiver",
              "jingle",
              "jingleSave",
              "map",
            ].includes(b.name),
          );
          const value = string(b.value ?? "", 60);
          const events = {
            visit: /^$/,
            quiz: /^[0-3]$/,
            forecast: /^[0-4]$/,
            forecastCategory: /^[0-3]$/,
            forecastSave: /^$/,
            receiver: /^$/,
            jingle: /^[0-8],[0-6],[0-7]$/,
            jingleSave: /^$/,
            map: /^[0-7],(?:[0-9]|1[0-4])$/,
          };
          check(events[b.name].test(value));
          if (b.name === "map" && get("SELECT 1 FROM events WHERE author=? AND name='map'", author))
            return send({ ok: true });
          run("INSERT INTO events VALUES(?,?,?,?)", author, b.name, value, Date.now());
          return send({ ok: true });
        }
        check(path === "/local/entry" && queues.includes(b.kind), "Заявка не распознана");
        const kind = b.kind,
          phase = phaseAt(config);
        validEmail();
        const email = profile;
        check(member || b.email, "Выберите рабочую почту");
        const row = {
          author,
          kind,
          email,
          name: member ? member.first + " " + member.last : string(b.name, 150, 1),
          city: member ? member.cityName : string(b.city, 150, 1),
          created: Date.now(),
          text: string(b.text, kind === "answers" ? 40 : kind === "chat" ? 300 : 3000, kind === "greetings" ? 0 : 1),
          status: kind === "chat" && !config.moderated ? "approved" : "pending",
          ...mediaOf(kind, b.media),
        };
        const mine = all(
          "SELECT id,kind,author,status,data,rev FROM entries WHERE kind=? AND author=?",
          kind,
          author,
        ).map(unpack);
        if (!config.preview) {
          if (kind === "traditions" || kind === "chat")
            check(phase >= 8 && phase <= 12, "Доступно во время эфира");
          if (kind === "answers") check(phase === b.round, "Прием ответов завершен");
          const door = { stories: 4, tracks: 2, cards: 6 }[kind];
          if (door) check(phase >= door && phase < 13, "Прием закрыт");
        }
        if (kind === "chat") check(config.chat, "Чат отключен");
        if (kind === "air")
          Object.assign(row, {
            phone: string(b.phone, 40, 5),
            team: string(b.team, 120),
            category: string(b.category, 80, 1),
          });
        if (kind === "greetings") {
          check(row.text || row.file, "Напишите привет или приложите запись");
          Object.assign(row, { to: string(b.to, 140, 1), consent: b.consent === true });
        }
        if (kind === "stories") {
          if (member) row.verified = true;
          row.category = string(b.category, 120, 1);
          row.consent = b.consent === true;
          check(topics.includes(row.category), "Выберите категорию из списка");
          const problem = storyTextError(b.text);
          check(!problem, problem);
          check(b.edit || mine.length < 3, "Уже отправлено три истории");
        }
        if (kind === "tracks") {
          const city = member
            ? Number.isSafeInteger(member.city) && profileCities[member.city]
            : Number.isSafeInteger(b.cityId)
              ? profileCities[b.cityId]
              : profileCities.find((candidate) => cityName(candidate) === row.city);
          const region = city && regions[regionOf([cityName(city), city.region?.fullname, city.region?.district])];
          check(region, "Укажите в профиле город, для которого определен регион");
          check(keyFor(row.text).length >= 2 && row.text.length <= 100);
          check(mine.length < 3, "Уже отправлено три трека");
          check(!mine.some((x) => keyFor(x.text) === keyFor(row.text)), "Этот трек уже предложен");
          row.city = cityName(city);
          row.region = region;
        }
        if (kind === "cards") check(mine.length < 5, "Исчерпан лимит открыток");
        if (kind === "answers") {
          check(answerRounds.includes(b.round));
          check(!get("SELECT draw FROM answer_rounds WHERE round=? AND draw IS NOT NULL", b.round),
            "Розыгрыш завершен, прием ответов закрыт", 409);
          if (member) Object.assign(row, { first: member.first, last: member.last, verified: true });
          row.round = b.round;
          const previous = mine.filter((x) => x.round === b.round);
          check(
            previous.length < 3 && !previous.some((x) => keyFor(x.text) === keyFor(row.text)),
            "Ответ уже принят или исчерпаны попытки",
          );
        }
        if (kind === "traditions")
          check(
            row.text.length >= 5 && row.text.length <= 300 && (!mine.length || b.edit),
            "Проверьте текст или ранее отправленную традицию",
          );
        if (b.edit) {
          const old = mine.find((x) => x.id === b.edit);
          check(
            ["traditions", "stories"].includes(kind) && old?.status === "pending",
            "Редактор уже обработал заявку",
            409,
          );
          const { author: a, kind: k, status, ...info } = row;
          run("UPDATE entries SET data=?,rev=rev+1 WHERE id=?", JSON.stringify(info), old.id);
          return send({ id: old.id });
        }
        return send({ id: insert(row) });
      }
      const admin = get("SELECT * FROM admin"),
        sid = digest(cookie("radioEditor"));
      const logged = !!admin && !!get("SELECT 1 FROM sessions WHERE hash=? AND expires>?", sid, Date.now());
      const duration = 8 * 3600;
      function session() {
        const secret = token();
        run("DELETE FROM sessions WHERE expires<=? OR hash=?", Date.now(), sid);
        run("INSERT INTO sessions VALUES(?,?)", digest(secret), Date.now() + duration * 1000);
        setCookie("radioEditor", secret, "/admin", duration);
        limits.delete("auth");
      }
      function verify(pass) {
        rate("auth", 10, 900000);
        const valid =
          typeof pass === "string" &&
          pass.length <= 256 &&
          admin &&
          timingSafeEqual(derive(pass, admin.salt), admin.hash);
        check(valid, "Неверный пароль", 401);
      }
      if (!post && path === "/admin/api/session")
        return send({ login: logged ? admin.login : null });
      if (path === "/admin/api/setup")
        return send({ error: "Страница не найдена" }, undefined, 404);
      if (post && path === "/admin/api/login") {
        verify(b.password);
        session();
        audit("login");
        return send({ login: admin.login });
      }
      check(logged, "Войдите в кабинет", 401);
      if (uploadDocument) {
        let filename;
        try {
          filename = decodeURIComponent(req.headers["x-document-name"] || "");
        } catch {
          check(false, "Проверьте имя файла");
        }
        const name = string(filename, 255, 1);
        check(/\.pdf$/i.test(name), "Выберите PDF-файл");
        const file = await readBody(req, maxDocumentBytes);
        check(file.subarray(0, 5).toString() === "%PDF-" &&
          file.subarray(-1024).includes("%%EOF"), "Выберите действительный PDF-файл");
        run(`INSERT INTO site_documents(kind,name,file) VALUES(?,?,?)
          ON CONFLICT(kind) DO UPDATE SET name=excluded.name,file=excluded.file`, uploadDocument, name, file);
        audit("document-" + uploadDocument);
        return send({ ok: true });
      }
      if (post && ["/admin/api/logout", "/admin/api/logout-all"].includes(path)) {
        if (path.endsWith("-all")) run("DELETE FROM sessions");
        else run("DELETE FROM sessions WHERE hash=?", sid);
        setCookie("radioEditor", "", "/admin", 0);
        audit(path);
        return send({ ok: true });
      }
      if (post && path === "/admin/api/password") {
        verify(b.old);
        check(b.password !== b.old, "Укажите другой пароль");
        run("UPDATE admin SET salt=?,hash=? WHERE id=1", ...credential(b.password));
        run("DELETE FROM sessions");
        session();
        audit("password");
        return send({ ok: true });
      }
      if (!post && path === "/admin/api/state") {
        const rows = all("SELECT id,kind,author,status,data,rev,mime FROM entries ORDER BY id DESC").map(
          unpack,
        );
        const storyRows = new Map(rows.filter((row) => row.kind === "stories").map((row) => [row.id, row]));
        for (const story of storyRows.values()) story.likes = 0;
        const categoryRanks = new Map();
        const likeTotals = all("SELECT story,COUNT(*) AS likes FROM story_likes GROUP BY story ORDER BY likes DESC,story DESC");
        for (const { story: id, likes } of likeTotals) {
          const story = storyRows.get(id);
          if (!story) continue;
          story.likes = likes;
          if (story.status !== "approved" || story.sample) continue;
          const rank = (categoryRanks.get(story.category) || 0) + 1;
          categoryRanks.set(story.category, rank);
          if (rank <= 3) story.storyRank = rank;
        }
        const events = all(
          "SELECT name,value,COUNT(*) n,COUNT(DISTINCT author) people FROM events GROUP BY name,value",
        );
        const metrics = get(
          "SELECT COUNT(DISTINCT author) total, COUNT(DISTINCT CASE WHEN created>? THEN author END) today,COUNT(DISTINCT CASE WHEN name='jingle' THEN author END) makers,COUNT(DISTINCT CASE WHEN name IN ('forecast','forecastCategory') THEN author END) listeners FROM events",
          Date.now() - 86400000,
        );
        return send({
          rows,
          config,
          version: settings.rev,
          documents: Object.fromEntries(all("SELECT kind,name FROM site_documents").map(({ kind, name }) => [kind, name])),
          events,
          metrics,
          blocked: all("SELECT author FROM blocks").map((r) => r.author),
          answerRounds: all("SELECT round,correct,draw FROM answer_rounds ORDER BY round").map((r) => ({
            ...r, draw: summarizeDraw(JSON.parse(r.draw)),
          })),
          answerDrawOpen: answerRounds.filter((round) => config.preview || phaseAt(config) > round),
        });
      }
      if (post && path === "/admin/api/answer-key") {
        check(answerRounds.includes(b.round));
        const correct = string(b.correct, 40, 1);
        check(keyFor(correct));
        const result = run(`INSERT INTO answer_rounds(round,correct) VALUES(?,?)
          ON CONFLICT(round) DO UPDATE SET correct=excluded.correct WHERE answer_rounds.draw IS NULL`,
          b.round, correct);
        check(result.changes, "Результат уже зафиксирован", 409);
        audit("answer-key", b.round);
        return send({ ok: true });
      }
      if (post && path === "/admin/api/answer-draw") {
        check(answerRounds.includes(b.round));
        check(config.preview || phaseAt(config) > b.round, "Дождитесь окончания приема ответов", 409);
        db.exec("BEGIN IMMEDIATE");
        let draw;
        try {
          const item = get("SELECT correct,draw FROM answer_rounds WHERE round=?", b.round);
          check(item?.correct, "Сначала сохраните правильный ответ");
          check(!item.draw, "Розыгрыш по этому окошку уже проведен", 409);
          check(b.correct === item.correct, "Правильный ответ изменился. Обновите список", 409);
          const entries = all(`SELECT id,kind,status,data FROM entries
            WHERE kind='answers' AND json_extract(data,'$.round')=? AND author NOT IN (SELECT author FROM blocks)
            ORDER BY id`, b.round).map(unpack);
          const candidates = eligibleAnswers(entries, b.round, item.correct);
          check(candidates.length, "Нет верных ответов от подтвержденных участников");
          const hash = digest(answerSnapshot(b.round, item.correct, candidates));
          check(b.hash === hash, "Список участников изменился. Обновите список", 409);
          draw = { round: b.round, correct: item.correct, candidates, hash, at: Date.now(),
            winnerIndex: randomInt(candidates.length) };
          run("UPDATE answer_rounds SET draw=? WHERE round=?", JSON.stringify(draw), b.round);
          audit("answer-draw", b.round);
          db.exec("COMMIT");
        } catch (e) {
          db.exec("ROLLBACK");
          throw e;
        }
        return send(summarizeDraw(draw));
      }
      if (!post && /^\/admin\/api\/answer-draw\/(8|9|10|11)$/.test(path)) {
        const row = get("SELECT draw FROM answer_rounds WHERE round=?", Number(path.split("/").at(-1)));
        check(row?.draw, "Розыгрыш еще не проведен", 404);
        return send(JSON.parse(row.draw));
      }
      if (!post && /^\/admin\/media\/\d+$/.test(path)) {
        const row = get("SELECT file,mime,data FROM entries WHERE id=?", Number(path.split("/").pop()));
        check(row, "Файл не найден", 404);
        const fixture = JSON.parse(row.data).fixture;
        if (fixture === "audio")
          return send(readFileSync(join(root, "../assets/snd/v1.mp3")), "audio/mpeg");
        if (fixture === "card")
          return send(readFileSync(join(root, "../assets/img/p13/radio.webp")), "image/webp");
        check(row.file, "Файл не найден", 404);
        return send(row.file, row.mime);
      }
      if (post && path === "/admin/api/settings") {
        const next = configOf(b.config);
        check(b.version === settings.rev, "Настройки уже изменились. Откройте раздел заново", 409);
        run("UPDATE settings SET rev=rev+1,data=? WHERE id=1", JSON.stringify(next));
        audit("settings");
        return send({ ok: true });
      }
      if (post && path === "/admin/api/message") {
        check(config.chat, "Включите чат в настройках");
        const id = insert({
          kind: "chat",
          name: string(b.name, 60, 1),
          text: string(b.text, 300, 1),
          host: true,
          author: "studio",
          created: Date.now(),
          status: "approved",
        });
        audit("message", id);
        return send({ id });
      }
      if (post && path === "/admin/api/edit") {
        check(Number.isSafeInteger(b.id));
        const x = get("SELECT * FROM entries WHERE id=?", b.id);
        check(x && x.rev === b.rev, "Заявка уже изменилась. Обновите список", 409);
        const data = JSON.parse(x.data);
        if (b.action === "block") {
          check(!data.host && typeof b.blocked === "boolean");
          if (b.blocked) run("INSERT OR IGNORE INTO blocks VALUES(?)", x.author);
          else run("DELETE FROM blocks WHERE author=?", x.author);
          run("UPDATE entries SET rev=rev+1 WHERE author=?", x.author);
        } else {
          let status = x.status;
          if (b.action === "status") {
            check(
              ["approved", "rejected", "pending"].includes(b.status) ||
                (onAir.includes(x.kind) && b.status === "aired"),
            );
            check(
              !(x.kind === "greetings" && !data.consent && b.status === "aired"),
              "Автор не разрешил передачу в эфир",
            );
            status = b.status;
          } else if (b.action === "track") {
            check(x.kind === "tracks" && regions.includes(b.region));
            data.original ??= data.text;
            data.text = string(b.text, 160, 2);
            data.region = b.region;
          } else {
            check(x.kind === "stories" && ["interesting", "selected"].includes(b.action));
            if (b.action === "selected" && !data.selected)
              check(data.consent === true, "Автор не разрешил озвучить историю в эфире");
            data[b.action] = !data[b.action];
          }
          run(
            "UPDATE entries SET data=?,status=?,rev=rev+1 WHERE id=?",
            JSON.stringify(data),
            status,
            x.id,
          );
        }
        audit(b.action === "status" ? b.status : b.action, x.id);
        return send({ ok: true });
      }
      send({ error: "Страница не найдена" }, undefined, 404);
    } catch (e) {
      if (!res.headersSent)
        send({ error: e.http ? e.message : "Не удалось выполнить операцию" }, undefined, e.http || 500);
    }
  });
  server.on("close", () => db.close());
  return server;
}
if (resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.umask(0o077);
  const port = Number(process.env.PORT || 48207);
  const folder =
    process.env.RADIO_LOCAL_DIR || join(homedir(), "Library", "Application Support", "RadioMTS-local");
  const publicOrigin = process.env.MTS_PUBLIC_ORIGIN;
  const smtp = process.env.MTS_PARTICIPANT_SMTP_URL;
  const from = process.env.MTS_PARTICIPANT_MAIL_FROM;
  const transport = smtp && from ? nodemailer.createTransport({
    url: smtp, requireTLS: true, connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 15000,
  }) : null;
  editorServer(folder, {
    publicOrigin,
    editorPassword: process.env.MTS_EDITOR_PASSWORD,
    sendParticipantCode: transport
      ? (to, code) => transport.sendMail({
          from, to: { address: to, name: "" }, ...participantCodeMail(code, publicOrigin),
        })
      : undefined,
  }).listen(port, publicOrigin ? "0.0.0.0" : "127.0.0.1", () =>
    console.log("Кабинет редактора «Радио МТС» запущен"),
  );
}
