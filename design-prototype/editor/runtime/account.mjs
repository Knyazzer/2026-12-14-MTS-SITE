import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { accountPasswordPattern, accountTokenPattern } from "../account-contract.mjs";
import { allowed, participantAuthor, writeMemberCookie } from "./auth.mjs";
import { check, deriveAsync, digest, string, token } from "./common.mjs";
import { normalizeMailAddress } from "./mail-history.mjs";

export const accountPaths = new Set([
  "/local/account-register", "/local/account-resend", "/local/account-recover", "/local/mail-status",
  "/local/account-link", "/local/account-complete", "/local/account-quick", "/local/account-reset",
  "/local/account-login", "/local/account-change", "/local/account-logout",
]);
const hour = 3600000;
const quickLifetime = 600000;
const resendSeconds = 60;
const sessionSeconds = 7 * 86400;
const emptySalt = "0".repeat(64);
const emptyHash = Buffer.alloc(64);
function passwordInput(value) {
  check(typeof value === "string" && accountPasswordPattern.test(value), "Пароль должен состоять из шести цифр");
  return value;
}
async function passwordMatches(value, account) {
  const hash = await deriveAsync(value, account?.password_salt || emptySalt);
  return timingSafeEqual(hash, account?.password_hash ? Buffer.from(account.password_hash, "hex") : emptyHash) &&
    Boolean(account?.password_hash);
}
async function passwordRecord(value) {
  const salt = token();
  return [salt, (await deriveAsync(passwordInput(value), salt)).toString("hex")];
}
function accountError(http, code, message, retryAfter) {
  throw Object.assign(new Error(message), { http, publicCode: code, retryAfter });
}
function invalidLink() {
  accountError(400, "AUTH_LINK_INVALID", "Эта ссылка больше не действует. Запроси новое письмо.");
}
function emailInput(value) {
  const email = normalizeMailAddress(string(value, 160, 3));
  if (!email)
    accountError(400, "AUTH_EMAIL_INVALID", "Проверь адрес почты");
  return email;
}

export async function accountAction(db, context, identity) {
  const { get, all, run, lock, rate } = db;
  const { path, b, send, accounts, sendParticipantMail, cookie, setCookie, config, key, requestId, trace, queuedMail, trackMail } = context;
  const operation = path.slice("/local/account-".length);
  const { visitorHash, hasVisitor, member, memberHash, cityAt, saveProfileCity, memberView } = identity;
  const mayUse = (email) => allowed(config, email);
  const lockAccount = (email) => lock("account/" + digest(email));
  const findAccount = (email) => get("SELECT * FROM participant_accounts WHERE email=?", email);
  const mailAccepted = (job) => send(job
    ? { status: "queued", job, retryAfterSeconds: resendSeconds }
    : { status: "accepted", retryAfterSeconds: resendSeconds }, undefined, 202);
  const consentVersion = async () => digest(JSON.stringify(await all(
    "SELECT kind,revision FROM site_documents WHERE kind IN ('consent','rules') ORDER BY kind",
  )));

  async function revokeActions(email, purposes = ["register", "quick", "reset"]) {
    await db.discardMail?.(email, purposes);
    await run(`DELETE FROM participant_auth_actions WHERE email=? AND purpose IN (${purposes.map(() => "?").join(",")})`,
      email, ...purposes);
  }
  async function issue(email, purpose, expires, data = null) {
    const secret = randomBytes(32).toString("base64url");
    const hash = digest(secret);
    await run("INSERT INTO participant_auth_actions VALUES(?,?,?,?,?)", hash, email, purpose, data, expires);
    return { secret, hash };
  }
  async function action(purpose) {
    if (typeof b.token !== "string" || !accountTokenPattern.test(b.token)) invalidLink();
    const row = await get("SELECT * FROM participant_auth_actions WHERE hash=? AND expires>?", digest(b.token), Date.now());
    if (!row || (purpose && row.purpose !== purpose) || !mayUse(row.email)) invalidLink();
    return row;
  }
  async function deliver(email, proof, message, expires) {
    trace("validated", "ok", { template: message.template });
    if (db.pg) {
      trackMail({ email, operation, template: message.template });
      const job = await db.enqueue({ visitor: visitorHash, proof, email, message, expires, requestId });
      trackMail({ jobId: job });
      queuedMail.push({ jobId: job, template: message.template });
      return job;
    }
    const jobId = randomUUID();
    const callback = (step, result, durationMs, detail) => trace(step, result, { jobId, durationMs, ...detail });
    const receipt = await sendParticipantMail(email, message, jobId, undefined, callback);
    trace("submission", "accepted", { jobId, providerJobId: receipt?.jobId });
  }
  async function throttle(email) {
    await rate("account-mail", db.pg ? 3000 : 100, 60000);
    const wait = await db.mailRate(digest(email), visitorHash);
    if (wait) accountError(429, "AUTH_MAIL_RATE_LIMITED", "Новое письмо пока нельзя запросить.", wait);
  }
  async function startSession(profile, { replaceOwn = true, login = false } = {}) {
    if (replaceOwn && cookie("radioMember")) {
      await run("DELETE FROM participant_sessions WHERE hash=?", memberHash);
      await db.emit?.("revoke:" + memberHash, {});
    }
    const secret = token();
    await run("INSERT INTO participant_sessions(hash,profile,expires) VALUES(?,?,?)",
      digest(secret), JSON.stringify(profile), Date.now() + sessionSeconds * 1000);
    if (login) await run("INSERT INTO events VALUES(?,?,?,?)", participantAuthor(profile.email), "login", "", Date.now());
    writeMemberCookie(setCookie, secret, sessionSeconds);
    return send({ member: await memberView(profile) });
  }
  async function updatePassword(email, [salt, hash]) {
    await run("UPDATE participant_accounts SET password_salt=?,password_hash=? WHERE email=?", salt, hash, email);
    await revokeActions(email);
    const revoked = await all(`DELETE FROM participant_sessions WHERE ${db.sessionEmail}=? RETURNING hash`, email);
    for (const row of revoked) await db.emit?.("revoke:" + row.hash, {});
    await run("SAVEPOINT password_notice");
    try {
      await deliver(email, digest(token()), { template: "changed" }, Date.now() + 86400000);
    } catch (error) {
      await run("ROLLBACK TO SAVEPOINT password_notice");
      if (db.pg) trackMail({ reason: error.publicCode || "NOTICE_UNAVAILABLE", jobId: null });
      context.metrics?.inc("mail_password_notice_failed");
      trace("queued", "failed", { template: "changed", code: error.publicCode });
    }
    await run("RELEASE SAVEPOINT password_notice");
  }

  if (path === "/local/account-logout") {
    await run("DELETE FROM participant_sessions WHERE hash=?", memberHash);
    if (cookie("radioMember")) await db.emit?.("revoke:" + memberHash, {});
    writeMemberCookie(setCookie);
    return send({ ok: true });
  }
  check(accounts, "Вход по рабочей почте пока недоступен", 503);
  if (path === "/local/mail-status") {
    check(db.pg && hasVisitor, "Заявка на отправку письма не найдена", 404);
    await rate("mail-status/" + visitorHash, 60, 60000);
    return send(await db.status(visitorHash, b.job));
  }

  if (["/local/account-register", "/local/account-resend", "/local/account-recover"].includes(path)) {
    check(hasVisitor, "Обнови страницу и попробуй ещё раз", 403);
    const email = emailInput(b.email);
    if (db.pg) check(key, "Нужен идентификатор команды");
    const replay = await db.previous?.(visitorHash, path, key, b);
    if (replay) return replay;
    const recover = path === "/local/account-recover";
    if (db.pg) trackMail({ email, operation, template: recover ? "recovery" : "register" });
    await lockAccount(email);
    const account = await findAccount(email);
    if (recover) {
      await throttle(email);
      if (!account || !mayUse(email)) {
        await db.assertMailCapacity?.();
        trace("validated", "no_message");
        return mailAccepted();
      }
      // On SQLite, retain the previous links after a failed direct submission.
      if (!db.pg) await run("SAVEPOINT direct_recovery");
      await revokeActions(email, ["quick", "reset"]);
      const expires = Date.now() + hour;
      const quickExpires = Date.now() + quickLifetime;
      const reset = await issue(email, "reset", expires);
      const quick = await issue(email, "quick", quickExpires);
      try {
        await deliver(email, reset.hash, { template: "recovery", token: reset.secret, expires,
          quickToken: quick.secret, quickExpires }, quickExpires);
      } catch (error) {
        if (db.pg) throw error;
        await run("ROLLBACK TO SAVEPOINT direct_recovery");
        context.metrics?.inc("mail_recovery_failed");
      }
      if (!db.pg) await run("RELEASE SAVEPOINT direct_recovery");
      return mailAccepted();
    }

    if (!mayUse(email)) accountError(403, "AUTH_ADDRESS_NOT_ALLOWED", "Этот адрес не входит в список разрешённых. Проверь рабочую почту.");
    if (account) accountError(409, "EMAIL_ALREADY_REGISTERED", "Эта почта уже зарегистрирована. Войди или восстанови доступ.");
    await throttle(email);
    let data;
    if (path === "/local/account-resend") {
      data = (await get("SELECT data FROM participant_auth_actions WHERE email=? AND purpose='register'", email))?.data;
      if (!data) return mailAccepted();
    } else {
      check(b.consent === true, "Подтверди согласие и правила акции");
      const city = cityAt(b.city);
      check(city, "Выбери город из списка");
      await lock("registration-terms", true);
      data = JSON.stringify({
        profile: { email, first: string(b.first, 40, 1), last: string(b.last, 40, 1),
          company: string(b.company, 120, 1), city: b.city, cityName: city.name, verified: true },
        consent: await consentVersion(), at: Date.now(),
      });
    }
    await revokeActions(email, ["register"]);
    const expires = Date.now() + hour;
    const link = await issue(email, "register", expires, data);
    try {
      const job = await deliver(email, link.hash, { template: "register", token: link.secret, expires }, expires);
      return job ? mailAccepted(job) : send({ status: "sent", retryAfterSeconds: resendSeconds }, undefined, 202);
    } catch (error) {
      if (db.pg) throw error;
      accountError(503, "MAIL_UNAVAILABLE", "Не удалось отправить письмо. Попробуй ещё раз.");
    }
  }

  if (path === "/local/account-login") {
    check(hasVisitor, "Обнови страницу и попробуй ещё раз", 403);
    const email = emailInput(b.email);
    const password = passwordInput(b.password);
    await rate("password-email/" + digest(email), 12, 900000);
    await rate("password-browser/" + visitorHash, 25, 60000);
    const account = await findAccount(email);
    const valid = await passwordMatches(password, account);
    check(valid && mayUse(email), "Проверь почту и пароль", 401);
    await lockAccount(email);
    const latest = await findAccount(email);
    check(latest?.password_hash === account.password_hash, "Проверь почту и пароль", 401);
    await db.forget?.("password-email/" + digest(email));
    return startSession(JSON.parse(latest.profile), { login: true });
  }

  if (path === "/local/account-change") {
    check(member, "Войди, чтобы сменить пароль", 401);
    const previous = passwordInput(b.currentPassword);
    const next = passwordInput(b.password);
    check(previous !== next, "Выбери пароль, отличный от текущего");
    await rate("password-change/" + digest(member.email), 8, 900000);
    const account = await findAccount(member.email);
    const valid = await passwordMatches(previous, account);
    check(valid, "Текущий пароль указан неверно", 401);
    const record = await passwordRecord(next);
    await lockAccount(member.email);
    const saved = await findAccount(member.email);
    check(saved?.password_hash === account.password_hash &&
      await get("SELECT 1 FROM participant_sessions WHERE hash=? AND expires>?", memberHash, Date.now()),
      "Данные входа изменились. Войди снова", 401);
    await updatePassword(member.email, record);
    return startSession(JSON.parse(saved.profile), { replaceOwn: false });
  }

  if (path === "/local/account-link") {
    await rate("account-link/" + visitorHash, 30, 60000);
    const link = await action();
    const pending = link.purpose === "register" ? JSON.parse(link.data) : null;
    const consent = pending ? await consentVersion() : null;
    return send({ purpose: link.purpose, expires: Number(link.expires),
      ...(consent ? { consentVersion: consent, consentChanged: pending.consent !== consent } : {}),
      switchAccount: Boolean(member && member.email !== link.email) });
  }

  const purpose = { "/local/account-complete": "register", "/local/account-reset": "reset", "/local/account-quick": "quick" }[path];
  check(purpose, "Действие не найдено", 404);
  await rate("account-confirm/" + visitorHash, 15, 60000);
  let link = await action(purpose);
  const changingBrowserAccount = () => member && member.email !== link.email && b.switchAccount !== true;
  if (purpose !== "reset" && changingBrowserAccount())
    accountError(409, "AUTH_SWITCH_ACCOUNT", "В этом браузере уже открыт другой аккаунт.");
  const record = purpose !== "quick" ? await passwordRecord(b.password) : null;
  await lockAccount(link.email);
  link = await action(purpose);
  const saved = await findAccount(link.email);
  if (purpose === "register") {
    if (saved) invalidLink();
    await lock("registration-terms", true);
    const pending = JSON.parse(link.data);
    const latestConsent = await consentVersion();
    if (pending.consent !== latestConsent &&
        !(b.consent === true && b.consentVersion === latestConsent)) {
      accountError(409, "AUTH_CONSENT_CHANGED", "Условия изменились. Подтверди актуальное согласие.");
    }
    const registeredAt = Date.now();
    await run(`INSERT INTO participant_accounts(email,profile,password_salt,password_hash,consent_version,consent_at,registered_at)
      VALUES(?,?,?,?,?,?,?)`, link.email, JSON.stringify(pending.profile), ...record, latestConsent,
      pending.consent === latestConsent ? pending.at : registeredAt, registeredAt);
    if (cityAt(pending.profile.city) && !await get("SELECT 1 FROM participant_cities WHERE email=?", link.email))
      await saveProfileCity(link.email, pending.profile.city);
    await revokeActions(link.email, ["register"]);
    return startSession(pending.profile);
  }
  if (!saved) invalidLink();
  if (purpose === "quick") {
    await run("DELETE FROM participant_auth_actions WHERE hash=?", link.hash);
    return startSession(JSON.parse(saved.profile), { login: true });
  }
  await updatePassword(link.email, record);
  if (member?.email === link.email) writeMemberCookie(setCookie);
  return send({ ok: true });
}
