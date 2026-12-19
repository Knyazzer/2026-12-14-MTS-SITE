export function startInteraction(operation, parentId) {
  const preview = globalThis.document?.querySelector?.('meta[name="radio-admin-preview"][content="1"]');
  const enabled = globalThis.document?.querySelector?.('meta[name="radio-accounts"][content="email"]') &&
    (!preview || /^card_(prepare|mask|generate|ready|download)$/.test(operation)) ||
    /^\/admin\/?$/.test(globalThis.location?.pathname ?? "");
  const id = enabled ? parentId ?? globalThis.crypto?.randomUUID?.() : undefined;
  const start = performance.now();
  let recorded = false;
  return {
    id,
    finish(result = "ok") {
      if (!id || recorded) return;
      recorded = true;
      const durationMs = Math.min(600000, Math.round(performance.now() - start));
      fetch("/local/telemetry", {
        method: "POST", headers: { "Content-Type": "application/json" }, keepalive: true,
        body: JSON.stringify({ operation, id, result, durationMs }),
      }).catch(() => {});
    },
  };
}

export function requestError(message, response) {
  const id = response.headers?.get?.("X-Request-ID");
  return Error(id ? `${message} Номер запроса ${id}` : message);
}
