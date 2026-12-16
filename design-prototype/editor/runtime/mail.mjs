import { readFileSync } from "node:fs";
import { participantMail, participantMailBanner } from "../participant-code-mail.mjs";
import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from "node:crypto";
import nodemailer from "nodemailer";
import parseAddresses from "nodemailer/lib/addressparser/index.js";
import { createUniSenderTransport } from "./unisender.mjs";

const limit = (name, fallback, max) => {
  const value = Number(process.env[name] ?? fallback);
  if (!Number.isSafeInteger(value) || value < 1 || value > max) throw Error("Проверьте " + name);
  return value;
};
const concurrency = () => limit("MTS_MAIL_CONCURRENCY", 8, 64);
const queueLimit = () => limit("MTS_MAIL_QUEUE_LIMIT", 2000, 100000);
const httpError = (http, message) => Object.assign(Error(message), { http });

function secret(key) {
  if (typeof key !== "string" || !/^[0-9a-f]{64}$/i.test(key)) throw Error("Нужен ключ шифрования очереди почты");
  return Buffer.from(key, "hex");
}

// Bind encrypted contents to a single job, including its original recipient session and deadline.
const aad = (job) => Buffer.from([job.id, job.visitor, job.code_hash, job.expires, job.template].join("/"));
function encrypt(key, job, email, message) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", secret(key), iv);
  cipher.setAAD(aad(job));
  return Buffer.concat([iv, cipher.update(JSON.stringify([email, message])), cipher.final(), cipher.getAuthTag()]);
}
function decrypt(key, job) {
  const data = job.payload;
  const cipher = createDecipheriv("aes-256-gcm", secret(key), data.subarray(0, 12));
  cipher.setAAD(aad(job));
  cipher.setAuthTag(data.subarray(-16));
  return JSON.parse(Buffer.concat([cipher.update(data.subarray(12, -16)), cipher.final()]).toString());
}

// Serialize admission only. Workers never hold this lock while delivering.
export async function assertMailCapacity(client) {
  await client.query("SELECT pg_advisory_xact_lock(hashtext('mts:mail:admission'))");
  const depth = await client.query("SELECT count(*) n FROM mail_jobs WHERE state IN ('queued','sending')");
  if (Number(depth.rows[0].n) >= queueLimit()) throw httpError(503, "Очередь писем заполнена. Попробуйте позже");
}

// Called in the same transaction that issues the links or commits the new password.
export async function enqueueMail(client, { visitor, proof, email, message, expires }, key) {
  const created = Date.now();
  if (expires <= created) throw httpError(409, "Запросите новое письмо");
  const job = { id: randomUUID(), visitor, code_hash: proof, expires, template: message.template };
  const payload = encrypt(key, job, email, message);
  await assertMailCapacity(client);
  await client.query(`INSERT INTO mail_jobs (id,visitor,code_hash,payload,state,created,expires,due,template)
    VALUES ($1,$2,$3,$4,'queued',$5,$6,$5,$7)`, [job.id, visitor, proof, payload, created, expires, job.template]);
  return job.id;
}

export async function mailStatus(client, visitor, id) {
  const unknown = () => httpError(404, "Заявка на отправку письма не найдена");
  if (typeof id !== "string" || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id)) throw unknown();
  const { rows } = await client.query(
    "SELECT state,reason,expires FROM mail_jobs WHERE id=$1 AND visitor=$2 AND template='register'", [id, visitor],
  );
  if (!rows[0]) throw unknown();
  const { state, reason, expires } = rows[0];
  if (reason === "replaced") return { status: "cancelled" };
  if (state === "failed" && reason === "unconfirmed") return { status: "unknown" };
  if (state === "sending" || state === "queued")
    return { status: Number(expires) <= Date.now() ? "expired" : "queued", nextCheckAfterSeconds: 2 };
  return { status: state };
}

export function createMailSender(smtpUrl, from, origin) {
  let url;
  try { url = new URL(smtpUrl); } catch { throw Error("Проверьте настройки SMTP"); }
  if (!["smtp:", "smtps:"].includes(url.protocol) || !from) throw Error("Проверьте настройки SMTP");
  // URL options must never enable SMTP debug logging, disable TLS or requeue outside the worker.
  url.search = "";
  const backendId = process.env.MTS_PARTICIPANT_UNISENDER_BACKEND_ID;
  const transport = backendId ? createUniSenderTransport(url, backendId, parseAddresses(from)) : nodemailer.createTransport({
    url: url.href, pool: true, maxConnections: concurrency(), maxRequeues: 0,
    requireTLS: true, connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 15000,
    disableFileAccess: true, disableUrlAccess: true,
  });
  const domain = String(from).match(/@([a-z0-9.-]+)>?$/i)?.[1] || "radio.invalid";
  const headers = url.hostname === "smtp.go2.unisender.ru"
    ? { "X-UNISENDER-GO": JSON.stringify({ track_links: 0, track_read: 0 }) } : undefined;
  const banner = readFileSync(participantMailBanner);
  const send = async (email, message, jobId, signal) => {
    const letter = participantMail(message, origin);
    // Keep file and URL access disabled in the SMTP transport.
    letter.attachments = letter.attachments.map(({ path, ...item }) => ({ ...item, content: banner }));
    const result = await transport.sendMail({
      from, to: { address: email, name: "" }, messageId: "<" + jobId + "@" + domain + ">", signal, headers,
      ...letter,
    });
    if (!result.accepted?.length) throw Error("Письмо не принято");
  };
  send.close = () => transport.close?.();
  return send;
}

// Retry only explicit temporary rejections or failures before submission.
function failure(error) {
  if (error.mailFailure) return error.mailFailure;
  const code = Number(error.responseCode);
  if (code >= 400 && code < 500) return "transient";
  if (code >= 500 && code < 600) return "rejected";
  if (error.command === "CONN" || ["ECONNREFUSED", "EDNS", "EAI_AGAIN", "ENOTFOUND"].includes(error.code ?? error.cause?.code)) return "transient";
  return "unconfirmed";
}

export async function maintain(pool, metrics, now) {
  // A crash between SMTP acceptance and final UPDATE has an uncertain outcome.
  // Leave the job ID for reconciliation instead of blindly resending the email.
  await pool.query(`UPDATE mail_jobs SET state='failed', reason='unconfirmed', payload=NULL
    WHERE state='sending' AND due<=$1`, [now]);
  await pool.query(`UPDATE mail_jobs SET state='expired', reason='timeout', payload=NULL
    WHERE state='queued' AND expires<=$1`, [now]);
  const { rows } = await pool.query(`SELECT count(*) n, min(created) oldest FROM mail_jobs
    WHERE state IN ('queued','sending')`);
  metrics.set("mail_depth", Number(rows[0].n));
  metrics.set("mail_oldest_seconds", rows[0].oldest ? Math.max(0, now - Number(rows[0].oldest)) / 1000 : 0);
  const cutoff = now - 86400000;
  for (const [table, condition, before] of [
    ["participant_codes", "expires", now], ["participant_sessions", "expires", now], ["participant_auth_actions", "expires", now],
    ["sessions", "expires", now], ["receipts", "created", cutoff], ["mail_jobs", "payload IS NULL AND created", cutoff],
  ]) {
    await pool.query(`DELETE FROM ${table} WHERE ctid IN
      (SELECT ctid FROM ${table} WHERE ${condition} < $1 LIMIT 500 FOR UPDATE SKIP LOCKED)`, [before]);
  }
}

export async function startWorker({ pool, key, send, rate, metrics }) {
  secret(key);
  const slots = concurrency(), perSecond = limit("MTS_MAIL_PER_SECOND", 10, 1000);
  const active = new Set();
  let stopped = false, running, cleanupAt = 0, resumeAt = 0;

  async function deliver(job) {
    const expires = Number(job.expires);
    async function finish(state, reason = null, delay = 0) {
      await pool.query(`UPDATE mail_jobs SET state=$2, reason=$3, due=$4,
        attempts=attempts-$5, payload=CASE WHEN $2='queued' THEN payload ELSE NULL END
        WHERE id=$1 AND state='sending' AND attempts=$6`,
      [job.id, state, reason, Date.now() + delay, Number(reason === "throttled"), job.attempts]);
      metrics.inc("mail_" + (state === "queued" ? reason : state));
    }
    if (job.template === "legacy") return finish("expired", "replaced");
    if (job.template !== "changed") {
      const current = await pool.query("SELECT 1 FROM participant_auth_actions WHERE hash=$1 AND expires>$2",
        [job.code_hash, Date.now()]);
      if (!current.rowCount) return finish("expired", "replaced");
    }
    let email, message;
    try {
      [email, message] = decrypt(key, job);
      if (message.template !== job.template) return finish("failed", "decryption");
    } catch {
      return finish("failed", "decryption");
    }
    try {
      await rate("smtp", perSecond, 1000);
    } catch (error) {
      if (error.http !== 429) metrics.inc("mail_rate_errors");
      resumeAt = Date.now() + 1000;
      return finish("queued", "throttled", 1000);
    }
    const remaining = expires - Date.now();
    if (remaining <= 0) return finish("expired", "timeout");
    try {
      const signal = AbortSignal.timeout(Math.min(remaining, 30000));
      await send(email, message, job.id, signal);
    } catch (error) {
      const reason = failure(error);
      const delay = 1000 * 4 ** (job.attempts - 1) + Math.floor(Math.random() * 500);
      if (reason === "transient" && job.attempts < 4 && Date.now() + delay < expires) {
        return finish("queued", "retry", delay);
      }
      return finish("failed", reason);
    }
    await finish("sent");
    metrics.observe("mail_seconds", (Date.now() - Number(job.created)) / 1000);
  }

  async function pump() {
    const now = Date.now();
    if (cleanupAt <= now) {
      await maintain(pool, metrics, now);
      cleanupAt = now + 5000;
    }
    if (stopped || active.size >= slots || resumeAt > now) return;
    // The single claim statement commits before any external call.
    const { rows } = await pool.query(`UPDATE mail_jobs SET state='sending', attempts=attempts+1, due=$1::bigint+60000
      WHERE id IN (SELECT id FROM mail_jobs WHERE state='queued' AND due<=$1 AND expires>$1
        ORDER BY due,created LIMIT $2 FOR UPDATE SKIP LOCKED) RETURNING *`, [now, slots - active.size]);
    for (const job of rows) {
      const task = deliver(job).catch(() => metrics.inc("mail_worker_errors")).finally(() => active.delete(task));
      active.add(task);
    }
  }

  function run() {
    if (!stopped) running ??= pump().finally(() => { running = undefined; });
    return running;
  }
  const timer = setInterval(() => run()?.catch(() => metrics.inc("mail_worker_errors")), 100);
  timer.unref();
  return {
    async tick() { await run(); await Promise.all(active); },
    async close() {
      stopped = true;
      clearInterval(timer);
      await running;
      await Promise.all(active);
      send.close?.();
    },
  };
}
