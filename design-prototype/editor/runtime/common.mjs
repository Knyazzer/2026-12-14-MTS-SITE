import { createHash, randomBytes, scrypt, scryptSync } from "node:crypto";
import { promisify } from "node:util";
import { defaults } from "../shared.mjs";
const token = () => randomBytes(32).toString("hex");
const digest = (s) => createHash("sha256").update(s).digest("hex");
const scryptOptions = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
const scryptAsync = promisify(scrypt);
const derive = (secret, salt) => scryptSync(secret, salt, 64, scryptOptions);
export const deriveAsync = (secret, salt) => scryptAsync(secret, salt, 64, scryptOptions);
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
  check(file.length <= 6 * 1024 * 1024, "Файл больше 6 МБ. Выберите файл меньшего размера", 413);
  check(file.length > 16, "Файл пуст или поврежден");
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
    "Файл поврежден или его формат не поддерживается",
  );
  return { file, mime };
}
export async function readBody(req, limit) {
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
function credential(password) {
  check(
    typeof password === "string" && password.trim().length >= 6 && password.length <= 256,
    "Пароль должен содержать от 6 до 256 знаков",
  );
  const salt = token();
  return [salt, derive(password, salt)];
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
export { token, digest, derive, check, string, list, configOf, mediaOf, body, credential, unpack };
