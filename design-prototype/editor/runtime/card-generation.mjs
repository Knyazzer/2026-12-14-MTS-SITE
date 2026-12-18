import { createHash, randomUUID } from "node:crypto";
import { check } from "./common.mjs";
import { stage } from "./operations.mjs";

const operation = "card_generation";
const admissionLock = "card-generation/admission";
const defaultConcurrency = 4;
const queueCapacity = 200;
const mediaCapacity = 256;
const resultLifetime = 60 * 60 * 1000;
const queueLifetime = 30 * 60 * 1000;
const leaseLifetime = 6 * 60 * 1000;
export const cardFileLimit = 3 * 1024 * 1024;
export const cardRequestLimit = Math.ceil(cardFileLimit * 4 / 3) + 1024;
export const cardGenerationPath = "/local/card-generation";
export const cardGenerationImagePath = cardGenerationPath + "/image";
const reasons = new Set(["expired", "provider_timeout", "provider_rejected", "provider_busy",
  "insufficient_funds", "unsafe_image", "invalid_result", "account_required"]);
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

export function generationLimit(value) {
  const limit = Number(value ?? 0);
  if (!Number.isSafeInteger(limit) || limit < 0 || limit > 100000) throw Error("Проверьте MTS_CARD_GENERATION_LIMIT");
  return limit;
}

function png(data) {
  if (!Buffer.isBuffer(data) || data.length < 33 || data.length > cardFileLimit ||
      data.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a" ||
      data.subarray(12, 16).toString("ascii") !== "IHDR") return null;
  const width = data.readUInt32BE(16);
  const height = data.readUInt32BE(20);
  return width >= 32 && height >= 32 && width <= 2048 && height <= 2048 ? { width, height } : null;
}

export function packCardGeneration(photo, mask) {
  const size = png(photo);
  const maskSize = png(mask);
  check(size && maskSize && size.width === maskSize.width && size.height === maskSize.height &&
    photo.length + mask.length <= cardFileLimit, "Нужны фото и маска одного размера, вместе до 3 МБ", 422);
  const header = Buffer.alloc(4);
  header.writeUInt32BE(photo.length);
  return Buffer.concat([header, photo, mask]);
}

export function cardGenerationInput(body) {
  const decode = (value) => {
    check(typeof value === "string" && value.length <= cardRequestLimit &&
      /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(value), "Нужны обработанное фото и маска в PNG", 422);
    return Buffer.from(value.slice(22), "base64");
  };
  check(body?.consent === true, "Подтверди согласие на обработку фото", 422);
  return packCardGeneration(decode(body.photo), decode(body.mask));
}

function unpackCardGeneration(source) {
  const end = source.readUInt32BE(0) + 4;
  return { photo: source.subarray(4, end), mask: source.subarray(end) };
}

async function counts(db) {
  if (!db.pg) return { waiting: 0, running: 0, spent: 0, uncertain: 0, ready: 0, failed: 0, stored: 0 };
  const row = await db.get(`SELECT
    COUNT(*) FILTER (WHERE state='queued') AS waiting,
    COUNT(*) FILTER (WHERE state='processing') AS running,
    COUNT(*) FILTER (WHERE charge='spent') AS spent,
    COUNT(*) FILTER (WHERE charge='uncertain') AS uncertain,
    COUNT(*) FILTER (WHERE state='ready') AS ready,
    COUNT(*) FILTER (WHERE state='failed') AS failed,
    COUNT(*) FILTER (WHERE result IS NOT NULL) AS stored
    FROM card_generation_jobs`);
  return Object.fromEntries(Object.entries(row).map(([field, value]) => [field, Number(value)]));
}

export async function cardGenerationStats(db, limit) {
  const { waiting, running, spent, uncertain, ready, failed } = await counts(db);
  const reserved = waiting + running;
  return { limit, remaining: Math.max(0, limit - spent - uncertain - reserved),
    reserved, waiting, running, spent, uncertain, ready, failed };
}

const selected = "id,state,reason,expires";
function view(row, now = Date.now()) {
  const expiresAt = Number(row.expires);
  const expired = row.reason === "expired" || (["ready", "queued"].includes(row.state) && expiresAt <= now);
  return { id: row.id, state: expired ? "expired" : row.state, reason: expired ? "expired" : row.reason, expiresAt };
}

export async function reserveCardGeneration(db, { author, source, limit, retry = false, now = Date.now() }) {
  check(db.pg && limit > 0, "Замена одежды пока недоступна", 503);
  const inputHash = createHash("sha256").update(source).digest("hex");
  await db.lock(admissionLock);
  const previous = await db.get(`SELECT ${selected},charge FROM card_generation_jobs WHERE author=? AND input_hash=?`, author, inputHash);
  if (previous && !(retry && previous.state === "failed" && previous.charge === "none")) return view(previous, now);
  const active = await db.get("SELECT 1 FROM card_generation_jobs WHERE author=? AND state IN ('queued','processing') LIMIT 1", author);
  check(!active, "Предыдущее фото ещё обрабатывается", 409);
  const used = await db.get("SELECT count(*) AS n FROM card_generation_jobs WHERE author=? AND charge<>'none'", author);
  check(Number(used.n) < 5, "Твои 5 генераций уже использованы", 429);
  const { waiting, running, spent, uncertain, stored } = await counts(db);
  check(limit > spent + uncertain + waiting + running, "Лимит генераций закончился", 429);
  check(waiting < queueCapacity && waiting + running + stored < mediaCapacity,
    "В очереди пока нет места. Попробуй чуть позже.", 429);
  const row = previous
    ? await db.get(`UPDATE card_generation_jobs SET state='queued', created=?, expires=?, source=?, provider_id=NULL, reason=NULL
      WHERE id=? RETURNING ${selected}`, now, now + queueLifetime, source, previous.id)
    : await db.get(`INSERT INTO card_generation_jobs (id,author,input_hash,state,created,expires,source)
      VALUES (?,?,?,'queued',?,?,?) RETURNING ${selected}`,
    randomUUID(), author, inputHash, now, now + queueLifetime, source);
  return { ...view(row, now), queued: true };
}

export async function cardGenerationStatus(db, author, id) {
  check(db.pg && uuid.test(id), "Задание недоступно", 404);
  const row = await db.get(`SELECT ${selected} FROM card_generation_jobs WHERE id=? AND author=?`, id, author);
  check(row, "Задание недоступно", 404);
  return view(row);
}

export async function cardGenerationImage(db, author, id, now = Date.now()) {
  check(db.pg && uuid.test(id), "Изображение недоступно", 404);
  const row = await db.get("SELECT result FROM card_generation_jobs WHERE id=? AND author=? AND expires>? AND state='ready'",
    id, author, now);
  check(row?.result, "Изображение недоступно", 404);
  return row.result;
}

export async function pruneCardGenerations(db, now = Date.now()) {
  await db.run(`UPDATE card_generation_jobs SET state='failed', reason='expired', source=NULL
    WHERE state='queued' AND expires<=?`, now);
  await db.run(`UPDATE card_generation_jobs SET state='failed', reason='provider_timeout', charge='uncertain',
    source=NULL, lease_until=NULL, lease_id=NULL
    WHERE state='processing' AND lease_until<=? AND (provider_id IS NULL OR expires<=?)`, now, now);
  await db.run("UPDATE card_generation_jobs SET result=NULL WHERE result IS NOT NULL AND expires<=?", now);
}

async function leaseJobs(store, concurrency, now) {
  return store.transaction(false, async (db) => {
    await db.lock(admissionLock);
    await pruneCardGenerations(db, now);
    const active = await db.get("SELECT count(*) AS n FROM card_generation_jobs WHERE state='processing' AND lease_until>?", now);
    const slots = Math.max(0, concurrency - Number(active.n));
    if (!slots) return [];
    return db.all(`WITH next AS (
      SELECT id FROM card_generation_jobs
      WHERE state='queued' OR (state='processing' AND provider_id IS NOT NULL AND lease_until<=?)
      ORDER BY created,id LIMIT ? FOR UPDATE SKIP LOCKED
    )
    UPDATE card_generation_jobs j SET state='processing', lease_id=?, lease_until=?
    FROM next WHERE j.id=next.id RETURNING j.id,j.lease_id,j.source,j.provider_id,j.created`,
    now, slots, randomUUID(), now + leaseLifetime);
  });
}

export const generationError = (reason, charge = "none") => Object.assign(Error(reason), { generationReason: reason, charge });

export async function processCardGenerations({ store, render, metrics, concurrency = defaultConcurrency, signal }) {
  if (signal?.aborted) return 0;
  const jobs = await leaseJobs(store, concurrency, Date.now());
  await Promise.all(jobs.map(async (job) => {
    const duration = () => Date.now() - Number(job.created);
    const started = Date.now();
    stage(metrics, operation, "queue", "dequeued", { jobId: job.id, durationMs: duration() });
    const record = async (providerId) => {
      await store.transaction(false, async (db) => {
        const { changes } = await db.run("UPDATE card_generation_jobs SET provider_id=?, source=NULL WHERE id=? AND lease_id=?",
          providerId, job.id, job.lease_id);
        if (!changes) throw generationError("provider_timeout", "uncertain");
      });
      stage(metrics, operation, "provider", "accepted", { jobId: job.id, providerId, durationMs: Date.now() - started });
    };
    let result, reason = null, charge;
    try {
      result = await render(job.source && unpackCardGeneration(job.source), {
        jobId: job.id, providerId: job.provider_id, record, signal,
      });
      if (!png(result)) throw generationError("invalid_result", "spent");
      charge = "spent";
    } catch (error) {
      if (signal?.aborted) return;
      reason = reasons.has(error?.generationReason) ? error.generationReason : "provider_timeout";
      charge = error?.charge ?? "uncertain";
      result = null;
    }
    const saved = await store.transaction(false, async (db) => {
      const updated = await db.run(`UPDATE card_generation_jobs SET state=?, reason=?, charge=?, result=?,
        source=NULL, lease_id=NULL, lease_until=NULL, expires=? WHERE id=? AND lease_id=?`,
      result ? "ready" : "failed", reason, charge, result ?? null, Date.now() + resultLifetime, job.id, job.lease_id);
      return updated.changes > 0;
    });
    if (saved) stage(metrics, operation, "generation", result ? "ok" : "failed",
      { jobId: job.id, reason, charge, durationMs: Date.now() - started });
  }));
  return jobs.length;
}

export function startCardGenerationWorker(options) {
  const controller = new AbortController();
  // Keep independent batches in flight. PostgreSQL enforces the limit across processes.
  const batches = new Set();
  const tick = () => {
    if (batches.size >= (options.concurrency ?? defaultConcurrency)) return;
    const batch = processCardGenerations({ ...options, signal: controller.signal })
      .catch(() => options.metrics?.inc("card_generation_worker_errors"))
      .finally(() => batches.delete(batch));
    batches.add(batch);
  };
  const timer = setInterval(tick, 1000);
  tick();
  return {
    async close() {
      clearInterval(timer);
      controller.abort();
      await Promise.allSettled(batches);
    },
  };
}
