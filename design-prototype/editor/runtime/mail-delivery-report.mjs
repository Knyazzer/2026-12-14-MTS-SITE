import { randomUUID } from "node:crypto";
import { applyMailDelivery, parseDeliveryEvent } from "./mail-webhook.mjs";
import { stage } from "./operations.mjs";

const endpoint = "https://goapi.unisender.ru/ru/transactional/api/v1/event-dump/";
const fields = ["event_time", "job_id", "from_email", "status", "delivery_status", "destination_response"];
const minute = 60_000;
const day = 24 * 60 * minute;
const limit = 50_000;
const maxBytes = 16 * 1024 * 1024;
const dumpId = /^[a-z0-9-]{8,64}$/i;
const csvTime = at => new Date(at).toISOString().slice(0, 19).replace("T", " ");

// The SMTP reply can contain commas, escaped quotes and multiple lines.
export function parseDeliveryReport(text, sender) {
  const rows = text.replace(/^\uFEFF/, "").matchAll(/(?:^|,|\r?\n)(?:"((?:[^"]|"")*)"|([^",\r\n]*))/g);
  const data = [];
  let header, width = 0, count = 0, consumed = 0, row = [];
  function finishRow() {
    if (row.length === 1 && row[0] === "") return;
    if (!header) {
      header = fields.map(field => row.indexOf(field));
      if (header.some(index => index < 0)) throw Error("report_header");
      width = row.length;
      return;
    }
    if (row.length !== width) throw Error("report_columns");
    const [time, id, from, status, reason, reply] = header.map(index => row[index]);
    count++;
    if (from.toLowerCase() !== sender) return;
    const event = parseDeliveryEvent({ event_time: time, job_id: id, status,
      delivery_info: { delivery_status: reason, destination_response: reply } });
    if (event) data.push(event);
  }
  for (const match of rows) {
    if (match.index !== consumed) throw Error("report_csv");
    consumed += match[0].length;
    if (match[0].startsWith("\n") || match[0].startsWith("\r\n")) {
      finishRow();
      row = [];
    }
    row.push(match[1]?.replaceAll('""', '"') ?? match[2]);
  }
  if (consumed !== text.replace(/^\uFEFF/, "").length) throw Error("report_csv");
  finishRow();
  return { data, count };
}

async function fileText(file, signal) {
  const url = new URL(file.url);
  const trusted = url.origin === "https://go2.s3.unisender.ru" ||
    (url.origin === "https://go2.unisender.ru" && url.pathname.startsWith("/event-dump/"));
  if (!trusted || url.username || url.password || !Number.isSafeInteger(file.size)
      || file.size < 0 || file.size > maxBytes) throw Error("report_file");
  const response = await fetch(url, { signal, redirect: "error" });
  if (!response.ok || !response.body) throw Error("report_download");
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > maxBytes) throw Error("report_size");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

export async function readDeliveryReport(files, sender, signal) {
  if (!Array.isArray(files)) throw Error("report_files");
  const data = [];
  let count = 0;
  for (const file of files) {
    const part = parseDeliveryReport(await fileText(file, signal()), sender);
    count += part.count;
    if (count >= limit) return { data: [], count };
    for (const event of part.data) data.push(event);
  }
  return { data, count };
}

export function startDeliveryReports({ redis, store, metrics, smtpUrl, sender, backendId }) {
  if (!backendId) return { close() {} };
  const smtp = new URL(smtpUrl);
  const address = sender?.trim().match(/(?:^|<)([^<>\s]+@radiomts\.ru)>?$/i)?.[1]?.toLowerCase();
  if (smtp.hostname !== "smtp.go2.unisender.ru" || !smtp.password || !address) return { close() {} };
  const access = decodeURIComponent(smtp.password);
  const stateKey = "mts:mail:delivery-report:v1:" + address;
  const lockKey = stateKey + ":lock";
  const controller = new AbortController();
  const timeout = () => AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]);
  let running;

  async function request(method, body) {
    const res = await fetch(endpoint + method + ".json", {
      method: "POST", redirect: "error", signal: timeout(),
      headers: { "Content-Type": "application/json", "X-API-KEY": access },
      body: JSON.stringify(body),
    });
    if (res.status === 404 && method !== "create") return null;
    const result = await res.json();
    if (!res.ok || result.status !== "success") throw Error("report_api_" + res.status);
    return result;
  }

  const save = state => redis.set(stateKey, JSON.stringify(state));
  async function sync() {
    const owner = randomUUID();
    if (await redis.set(lockKey, owner, "PX", 120_000, "NX") !== "OK") return;
    try {
      const state = JSON.parse(await redis.get(stateKey) || "{}");
      const now = Date.now();
      const pending = state.pending;
      if (!pending) {
        if (state.lastRequested && now - state.lastRequested < minute) return;
        const start = Math.max(now - 3 * day, (state.cursor || now - day) - 2 * minute);
        const end = Math.min(now - 15_000, start + (state.span || day));
        if (end <= start) return;
        const jobs = await store.transaction(true, db => db.get(`SELECT 1 FROM mail_requests
          WHERE template='register' AND created>=? AND created<?
            AND job->>'provider_job_id' IS NOT NULL AND job->>'state' IN ('sending','sent')
            AND COALESCE(job->>'provider_status','') NOT IN ('delivered','hard_bounced') LIMIT 1`,
        start - 2 * day, end));
        const next = { ...state, lastRequested: now };
        if (!jobs) return save({ ...next, cursor: end });
        await save(next);
        const result = await request("create", { start_time: csvTime(start), end_time: csvTime(end),
          filter: { email_from: address }, dump_fields: fields, limit, all_projects: false });
        if (!dumpId.test(result.dump_id ?? "")) throw Error("report_id");
        await save({ ...next, pending: { id: result.dump_id, start, end, started: now } });
        return;
      }

      if (!dumpId.test(pending.id ?? "")) throw Error("report_state");
      if (pending.applied) {
        await request("delete", { dump_id: pending.id });
        await save({ ...state, pending: null });
        return;
      }
      const result = await request("get", { dump_id: pending.id });
      const dump = result?.event_dump;
      if (result && dump?.dump_id !== pending.id) throw Error("report_mismatch");
      if (!dump || dump.dump_status === "failed" || now - pending.started > 10 * minute) {
        await request("delete", { dump_id: pending.id });
        await save({ ...state, pending: null });
        throw Error("report_incomplete");
      }
      if (dump.dump_status !== "ready") return;
      const report = await readDeliveryReport(dump.files, address, timeout);
      if (report.count >= limit) {
        // Never skip the remainder of a full export. Retry the same interval in smaller windows.
        await request("delete", { dump_id: pending.id });
        await save({ ...state, span: Math.max(minute, Math.floor((pending.end - pending.start) / 2)), pending: null });
        metrics.inc("mail_delivery_report_full");
        return;
      }
      for (let offset = 0; offset < report.data.length; offset += 400) {
        const updates = await store.transaction(false, db => applyMailDelivery(db, report.data.slice(offset, offset + 400)));
        for (const change of updates) stage(metrics, "mail_" + change.template, "delivery", change.provider_status, {
          requestId: change.request_id, jobId: change.id, providerJobId: change.provider_job_id,
          reason: change.provider_reason, smtpCode: change.recipient_smtp_code, providerAt: Number(change.provider_at),
          durationMs: Math.max(0, Number(change.provider_at) - Number(change.created)),
        });
      }
      await save({ ...state, cursor: pending.end, pending: { ...pending, applied: true } });
      metrics.set("mail_delivery_report_last_success_seconds", Math.floor(now / 1000));
      await request("delete", { dump_id: pending.id });
      await save({ ...state, cursor: pending.end, pending: null });
    } finally {
      await redis.eval("if redis.call('GET',KEYS[1])==ARGV[1] then return redis.call('DEL',KEYS[1]) end", 1, lockKey, owner);
    }
  }

  function tick() {
    if (running) return;
    running = sync().catch(error => {
      if (controller.signal.aborted) return;
      metrics.inc("mail_delivery_report_errors");
      console.warn("Mail delivery report", /^report_[a-z0-9_]+$/.test(error.message) ? error.message : (error.code ?? error.name));
    }).finally(() => { running = undefined; });
  }
  const timer = setInterval(tick, 15_000);
  tick();
  return { async close() { clearInterval(timer); controller.abort(); await running; } };
}
