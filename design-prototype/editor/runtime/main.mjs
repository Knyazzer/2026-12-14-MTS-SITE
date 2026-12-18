import { once } from "node:events";
import { editorServer } from "../server.mjs";
import { postgresStore } from "./postgres.mjs";
import { startRelay } from "./relay.mjs";
import { startGateway } from "./gateway.mjs";
import { createMailSender, startWorker, maintain } from "./mail.mjs";
import { startDeliveryReports } from "./mail-delivery-report.mjs";
import { connect, diagnostics } from "./services.mjs";
import { configuredAdmins } from "./auth.mjs";
import { generationLimit, pruneCardGenerations, startCardGenerationWorker } from "./card-generation.mjs";
import { createIdeogramRenderer } from "./ideogram.mjs";

async function serve(server, port) {
  server.listen(port, "0.0.0.0");
  await once(server, "listening");
}

async function start() {
  const env = process.env;
  const role = env.MTS_ROLE;
  if (!["api", "gateway", "relay", "worker", "card-worker"].includes(role)) throw Error("Проверьте MTS_ROLE");
  const origin = env.MTS_PUBLIC_ORIGIN;
  if (!origin || new URL(origin).protocol !== "https:" || new URL(origin).origin !== origin) throw Error("Нужен HTTPS origin");
  const accounts = env.MTS_ACCOUNTS === "email";
  const initialAdmins = configuredAdmins(env.MTS_ADMIN_EMAILS);
  if (accounts && ["api", "gateway"].includes(role) && !initialAdmins.size)
    throw Error("Укажите MTS_ADMIN_EMAILS для единого входа администраторов");
  const key = env.MTS_MAIL_KEY;
  if (accounts && ["api", "worker"].includes(role) && !/^[0-9a-f]{64}$/i.test(key ?? "")) throw Error("Проверьте ключ очереди");
  const cardGenerationLimit = generationLimit(env.MTS_CARD_GENERATION_LIMIT);
  const render = role === "card-worker" ? createIdeogramRenderer(env.MTS_IDEOGRAM_API_KEY) : null;
  const deps = await connect(role, env.MTS_DATABASE_URL, env.MTS_REDIS_URL);
  const store = postgresStore({ ...deps, key });
  let service;
  if (role === "api") {
    const server = editorServer(null, {
      store, metrics: deps.metrics,
      publicOrigin: origin, accounts, initialAdmins, mailWebhookKey: env.MTS_UNISENDER_WEBHOOK_KEY,
      cardGenerationLimit, cardGenerationEnabled: accounts && cardGenerationLimit > 0 && env.MTS_CARD_GENERATION_ENABLED === "1",
    });
    service = { server, close: () => new Promise(resolve => server.close(resolve)) };
  } else if (role === "gateway") service = await startGateway({ ...deps, origin, accounts, initialAdmins });
  else if (role === "relay") service = await startRelay(deps);
  else if (role === "card-worker") {
    service = startCardGenerationWorker({ store, render, metrics: deps.metrics });
  } else if (accounts) {
    const send = createMailSender(env.MTS_PARTICIPANT_SMTP_URL, env.MTS_PARTICIPANT_MAIL_FROM, origin);
    const worker = await startWorker({ ...deps, key, send });
    const reports = startDeliveryReports({ ...deps, store,
      smtpUrl: env.MTS_PARTICIPANT_SMTP_URL, sender: env.MTS_PARTICIPANT_MAIL_FROM,
      backendId: env.MTS_PARTICIPANT_UNISENDER_BACKEND_ID });
    service = { async close() { await Promise.all([reports.close(), worker.close()]); } };
  } else {
    const job = setInterval(() => maintain(deps.pool, deps.metrics, Date.now())
      .catch(() => deps.metrics.inc("maintenance_errors")), 30000);
    service = { close: () => clearInterval(job) };
  }
  // Expire temporary media even if the outbound image worker is stopped.
  let pruning;
  const expire = () => {
    pruning ??= store.transaction(false, pruneCardGenerations)
      .catch(() => deps.metrics.inc("card_generation_cleanup_errors"))
      .finally(() => { pruning = undefined; });
  };
  const cardCleanup = role === "worker" ? setInterval(expire, 60000) : undefined;
  if (service.server) await serve(service.server, Number(env.PORT ?? 8080));
  const internal = diagnostics(deps, role);
  await serve(internal, 9091);
  console.log("MTS ready", role);
  let closing = false;
  async function stop() {
    if (closing) return;
    closing = true;
    internal.close();
    clearInterval(cardCleanup);
    await Promise.all([service.close(), pruning]);
    await deps.close();
  }
  for (const signal of ["SIGTERM", "SIGINT"]) process.once(signal, () => {
    stop().catch(() => { process.exitCode = 1; });
  });
}

start().catch((e) => {
  console.error("Runtime startup failed", process.env.MTS_ROLE, e.code ?? e.name);
  process.exit(1);
});
