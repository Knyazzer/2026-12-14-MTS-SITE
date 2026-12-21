import { timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import { setTimeout as sleep } from "node:timers/promises";
import { cardFileLimit, generationError, packCardGeneration } from "./card-generation.mjs";
import { cardReviewPreview, mergeCardOutpaint, prepareCardOutpaint } from "./card-image.mjs";
import { check } from "./common.mjs";

export const cardAccountPath = "/admin/api/card-account";
const controlAddress = "http://card-worker:9092";
const capacityPath = "/capacity";
const bridgeOrigin = "https://agent-api.knzteam.ru";
const bridgePath = bridgeOrigin + "/mts-card-codex/v1";
const keyPattern = /^[a-f0-9]{64}$/;
const jobImagePath = /^\/jobs\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\/image$/;
const accountActions = new Map([["connect", "/account/login"], ["cancel", "/account/cancel"]]);
const fallbackReasons = new Set(["quality_rejected", "quality_check_unavailable", "provider_timeout", "invalid_result", "mask_mismatch"]);
const qualityOutcomes = new Set(["passed", "repaired", "fallback"]);

export function codexConcurrency(value) {
  const count = Number(value ?? 1);
  if (!Number.isInteger(count) || count < 1 || count > 30) throw Error("Проверьте MTS_CARD_CODEX_CONCURRENCY");
  return count;
}

function request(url, { signal, ...options } = {}) {
  const timeout = AbortSignal.timeout(15000);
  return fetch(url, { ...options, signal: signal ? AbortSignal.any([signal, timeout]) : timeout, redirect: "error" });
}

export function createCardCodexBridge(key) {
  if (!keyPattern.test(key ?? "")) throw Error("Нужен MTS_CARD_CODEX_BRIDGE_KEY");
  const call = (path, params = {}) => request(bridgePath + path, {
    ...params, headers: { Authorization: "Bearer " + key, ...params.headers },
  });
  return {
    call,
    async render(source, { jobId, providerId, record, recordTokens, report, signal, compose, allowOutpaint = true }) {
      const deadline = AbortSignal.timeout(5 * 60 * 1000);
      const stop = signal ? AbortSignal.any([signal, deadline]) : deadline;
      const path = "/jobs/" + jobId;
      if (!providerId) {
        const body = packCardGeneration(source.photo, source.mask);
        let accepted = false;
        let allBusy = true;
        for (let attempt = 0; attempt < 4; attempt++) {
          // The remote job has the same UUID across transport retries.
          const submitStarted = performance.now();
          const response = await call(path, { method: "POST", body, signal: stop,
            headers: { "Content-Type": "application/octet-stream", ...(compose && { "X-MTS-Card-Review": "1" }),
              ...(allowOutpaint && compose && !source.mask && { "X-MTS-Card-Outpaint": "1" }) } }).catch(() => null);
          const status = response?.status;
          report?.("bridge_submit", response?.ok ? "ok" : status === 429 ? "busy" : "failed",
            { attempt: attempt + 1, status, durationMs: Math.round(performance.now() - submitStarted) });
          allBusy &&= status === 429;
          if (response?.ok) {
            const job = await response.json();
            if (job.id !== jobId) break;
            await record(jobId, job.profile);
            accepted = true;
            break;
          }
          await response?.body?.cancel();
          if (allBusy) throw Object.assign(generationError("provider_busy"), { requeue: true });
          if (status === 409) throw generationError("account_required");
          if (status && status < 500 && status !== 429) throw generationError("provider_rejected");
          if (attempt < 3) await sleep(2000 * (attempt + 1), undefined, { signal: stop });
        }
        if (!accepted) {
          throw generationError("provider_timeout", "uncertain");
        }
      } else if (providerId !== jobId) {
        throw generationError("provider_timeout", "uncertain");
      }
      async function download(suffix) {
        const started = performance.now();
        try {
          const file = await call(path + suffix, { signal: stop });
          const size = Number(file.headers.get("content-length"));
          if (!file.ok || !Number.isInteger(size) || size < 33 || size > cardFileLimit) {
            await file.body?.cancel();
            throw Error("Invalid image length");
          }
          const image = Buffer.from(await file.arrayBuffer());
          if (image.length !== size) throw Error("Incomplete image");
          report?.("bridge_download", "ok", { resultBytes: image.length,
            durationMs: Math.round(performance.now() - started) });
          return image;
        } catch {
          report?.("bridge_download", "failed", { durationMs: Math.round(performance.now() - started) });
          throw generationError("invalid_result", "spent");
        }
      }

      let candidate, usable, expansion;
      async function submitReview({ attempt, review, trimRegion, outpaint, repairReason }) {
        if (review !== 1 || !compose || ![1, 2].includes(attempt)) throw generationError("quality_check_unavailable", "spent");
        if (candidate?.attempt !== attempt) {
          const edited = await download("/candidate/" + attempt);
          const repair = attempt === 2 && repairReason === "framing";
          let image;
          if (repair) {
            const started = performance.now();
            image = expansion && await mergeCardOutpaint(expansion, edited).catch(() => null);
            if (image?.length > cardFileLimit) image = null;
            report?.("outpaint", image ? "ok" : "fallback", { attempt, durationMs: Math.round(performance.now() - started) });
            expansion = undefined;
          } else {
            image = await compose(edited, trimRegion).catch(error => {
              if (error.generationReason !== "mask_mismatch") throw error;
              return null;
            });
          }
          if (image) usable = { attempt, image };
          if (attempt === 1 && allowOutpaint && outpaint === true && image) {
            expansion = await prepareCardOutpaint(image).catch(() => null);
            if (expansion?.preview.length > cardFileLimit) expansion = null;
            if (expansion) report?.("outpaint", "requested", { attempt, edges: expansion.cuts.length });
          }
          const outpaintPreview = attempt === 1 ? expansion?.preview : null;
          const preview = (repair && image) || outpaintPreview || await cardReviewPreview(image ?? edited).catch(() => {
            throw generationError("quality_check_unavailable", "spent");
          });
          candidate = { attempt, maskMismatch: !image, outpaint: Boolean(outpaintPreview), preview };
        }
        if (!candidate.preview) return;
        const started = performance.now();
        const response = await call(path + "/review/" + attempt, {
          method: "POST", body: candidate.preview, signal: stop, headers: {
            "Content-Type": "image/png", ...(candidate.maskMismatch && { "X-MTS-Mask-Mismatch": "1" }),
            ...(candidate.outpaint && { "X-MTS-Card-Outpaint": "1" }),
          },
        }).catch(() => null);
        report?.("bridge_review_submit", response?.ok ? "ok" : "failed",
          { attempt, status: response?.status, durationMs: Math.round(performance.now() - started) });
        await response?.body?.cancel();
        if (response?.ok) candidate.preview = null;
        else if (response?.status >= 400 && response.status < 500 && response.status !== 429) {
          throw generationError("quality_check_unavailable", "spent");
        }
      }

      let polls = 0, pollErrors = 0, attempts;
      try {
        while (!stop.aborted) {
          polls++;
          const response = await call(path, { signal: stop }).catch(() => null);
          if (response?.ok) {
            const job = await response.json();
            if (job.id !== jobId) throw generationError("provider_timeout", "uncertain");
            recordTokens?.(job.tokens);
            attempts = job.attempts ?? job.attempt ?? attempts;
            if (job.state === "ready" || job.state === "failed") {
              report?.("bridge_processing", job.state === "ready" ? "ok" : "failed",
                { durationMs: job.elapsedMs, polls, pollErrors, attempts, repairReason: job.repairReason });
              if (job.state === "failed") throw generationError(job.reason, job.charge);
              if (job.review !== 1) return download("/image");
              if (!compose || ![1, 2].includes(job.attempt)) throw generationError("quality_check_unavailable", "spent");
              let image = usable?.attempt === job.attempt ? usable.image : await download("/image");
              if (usable?.attempt !== job.attempt && job.composed !== true) image = await compose(image, job.trimRegion);
              if (qualityOutcomes.has(job.qualityOutcome)) {
                report?.("quality_review", job.qualityOutcome, {
                  reason: job.qualityReason, attempt: job.attempt, attempts, durationMs: job.reviewMs, tokens: job.reviewTokens,
                });
              }
              return { image, composed: true };
            }
            if (job.state === "candidate") await submitReview(job);
          } else {
            pollErrors++;
            await response?.body?.cancel();
            if (response?.status === 404) {
              report?.("bridge_processing", "missing", { polls, pollErrors });
              throw generationError("provider_timeout", "uncertain");
            }
          }
          await sleep(2500, undefined, { signal: stop }).catch((error) => {
            if (!stop.aborted) throw error;
          });
        }
        report?.("bridge_processing", signal?.aborted ? "cancelled" : "timeout", { polls, pollErrors });
        throw generationError("provider_timeout", "uncertain");
      } catch (error) {
        const reason = error?.generationReason;
        if (!usable || signal?.aborted || !fallbackReasons.has(reason)) throw error;
        report?.("quality_review", "fallback", { reason, attempt: usable.attempt, attempts });
        return { image: usable.image, composed: true };
      }
    },
  };
}

export function createCardAccountClient(key) {
  if (!keyPattern.test(key ?? "")) throw Error("Нужен MTS_CARD_CODEX_CONTROL_KEY");
  return async (owner, action) => {
    const path = action ? accountActions.get(action) : "/account";
    check(path, "Проверьте действие");
    let response, body;
    try {
      response = await request(controlAddress + path, { method: action ? "POST" : "GET",
        headers: { Authorization: "Bearer " + key, "X-MTS-Admin": owner } });
      body = await response.json();
    } catch {
      check(false, "Сервис подключения ChatGPT временно недоступен", 503);
    }
    if (response.status === 409) check(false, "Вход в ChatGPT уже начат. Дождитесь окончания подключения.", 409);
    check(response.ok, "Сервис подключения ChatGPT временно недоступен", 503);
    return { enabled: true, ...body };
  };
}

export function createCardCapacityClient(key) {
  if (!keyPattern.test(key ?? "")) throw Error("Нужен MTS_CARD_CODEX_CONTROL_KEY");
  let cached, expires = 0, pending;
  return () => {
    if (Date.now() < expires) return Promise.resolve(cached);
    pending ??= request(controlAddress + capacityPath, { signal: AbortSignal.timeout(3000),
      headers: { Authorization: "Bearer " + key } })
      .then(async (response) => {
        if (!response.ok) return { slots: 0 };
        const state = await response.json();
        return Number.isInteger(state.slots) && state.slots >= 0 && state.slots <= 30 ? state : { slots: 0 };
      })
      .catch(() => ({ slots: 0 }))
      .then((state) => {
        cached = state;
        expires = Date.now() + (state.slots ? 10000 : 2000);
        return state;
      })
      .finally(() => { pending = undefined; });
    return pending;
  };
}

export function createCardImageDeleteClient(key) {
  if (!keyPattern.test(key ?? "")) throw Error("Нужен MTS_CARD_CODEX_CONTROL_KEY");
  return async (jobId) => {
    const path = "/jobs/" + jobId + "/image";
    check(jobImagePath.test(path), "Некорректный номер задания");
    const deleted = await request(controlAddress + path, { method: "DELETE", signal: AbortSignal.timeout(6000),
      headers: { Authorization: "Bearer " + key } })
      .then(async (response) => response.ok && (await response.json()).deleted === true)
      .catch(() => false);
    check(deleted, "Не удалось удалить временный файл открытки. Попробуй ещё раз.", 503);
  };
}

export function cardAccountServer(bridge, key, concurrency = 1) {
  if (!keyPattern.test(key ?? "")) throw Error("Нужен MTS_CARD_CODEX_CONTROL_KEY");
  const credential = Buffer.from("Bearer " + key);
  return createServer(async (req, res) => {
    const send = (code, body) => {
      res.writeHead(code, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      res.end(JSON.stringify(body));
    };
    const supplied = Buffer.from(req.headers.authorization ?? "");
    if (supplied.length !== credential.length || !timingSafeEqual(supplied, credential))
      return send(401, { error: "unauthorized" });
    if (req.method === "DELETE" && jobImagePath.test(req.url)) {
      try {
        const response = await bridge.call(req.url, { method: "DELETE", signal: AbortSignal.timeout(4000) });
        return send(response.status, await response.json());
      } catch {
        return send(503, { error: "unavailable" });
      }
    }
    if (req.method === "GET" && req.url === capacityPath) {
      try {
        const response = await bridge.call(capacityPath, { signal: AbortSignal.timeout(2000) });
        if (response.status === 404) {
          const error = await response.json();
          return error.error === "not_found" ? send(200, { slots: 1 }) : send(503, { slots: 0 });
        }
        if (!response.ok) {
          await response.body?.cancel();
          return send(503, { slots: 0 });
        }
        const state = await response.json();
        const slots = Number.isInteger(state.slots) && state.slots > 0 ? Math.min(concurrency, state.slots) : 0;
        return send(200, { slots, profile: state.profile });
      } catch {
        return send(503, { slots: 0 });
      }
    }
    const owner = req.headers["x-mts-admin"];
    if (typeof owner !== "string" || !keyPattern.test(owner)) return send(401, { error: "unauthorized" });
    const allowed = req.method === "GET" && req.url === "/account" ||
      req.method === "POST" && [...accountActions.values()].includes(req.url);
    if (!allowed) return send(404, { error: "not_found" });
    try {
      const response = await bridge.call(req.url, { method: req.method, headers: { "X-MTS-Admin": owner } });
      const state = await response.json();
      if (response.ok && req.method === "GET") {
        state.concurrency = Math.min(concurrency, Number.isInteger(state.concurrency) ? state.concurrency : 1);
      }
      return send(response.status, state);
    } catch {
      return send(503, { error: "unavailable" });
    }
  });
}
