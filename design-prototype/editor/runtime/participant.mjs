import { randomInt, timingSafeEqual } from "node:crypto";
import { profileCities, cityLabel } from "../profile-cities.mjs";
import { chatBlockKey, regions, queues, keyFor, phaseAt } from "../shared.mjs";
import { regionOf } from "../../map-geography.mjs";
import { topics } from "../../content.js";
import { storyTextError } from "../../story-text.mjs";
import { answerRounds } from "../answer-draw.mjs";
import { allowed, binding } from "./auth.mjs";
import { check, string, list, token, digest, unpack, mediaOf } from "./common.mjs";
const cityName = (city) => cityLabel(city.name);

export async function participant(db, context) {
  const { get, all, run, insert, rate } = db;
  const { path, post, b, send, publicOrigin, sendParticipantCode, cookie, setCookie, config, key } = context;
  function cityAt(index) {
    if (!Number.isSafeInteger(index) || index < 0) return undefined;
    if (index < profileCities.length) return profileCities[index];
    const foreign = config.foreignCities?.[index - profileCities.length];
    return foreign && { name: foreign[0], region: { fullname: foreign[1] } };
  }
  if (publicOrigin && (path === "/local/check-email" ||
    (path === "/local/entry" && !sendParticipantCode))) {
    return send({ error: "Регистрация и прием заявок пока закрыты" }, undefined, 403);
  }
  const visitor = cookie("radioVisitor");
  const id = /^[a-f0-9]{64}$/.test(visitor) ? visitor : token();
  const visitorHash = digest(id);
  if (id !== visitor) setCookie("radioVisitor", id, "/local", 86400 * 30);
  const memberHash = digest(cookie("radioMember"));
  const account = sendParticipantCode && await get(
    "SELECT profile FROM participant_sessions WHERE hash=? AND expires>?", memberHash, Date.now(),
  );
  const allowedParticipantEmail = (email) => allowed(config, email);
  async function withProfileCity(member) {
    const saved = await get("SELECT city FROM participant_cities WHERE email=?", member.email);
    const city = saved && cityAt(saved.city);
    return city ? { ...member, city: saved.city, cityName: cityName(city) } : member;
  }
  async function saveProfileCity(email, city) {
    await run("INSERT INTO participant_cities(email,city) VALUES(?,?) ON CONFLICT(email) DO UPDATE SET city=excluded.city",
      email, city);
    await db.emit?.("user:" + digest("participant/" + email), { type: "mine" });
  }
  const savedMember = account ? JSON.parse(account.profile) : null;
  const member = savedMember && allowedParticipantEmail(savedMember.email) ? savedMember : null;
  if (!post && path === "/local/support-profile") {
    return send({ account: member?.verified ? {
      id: digest("participant/" + member.email), name: [member.first, member.last].join(" ").trim(), email: member.email,
    } : null });
  }
  const profile = member?.email ?? string(b.email ?? "anna@example.org", 160, 3).toLowerCase();
  const author = member ? digest("participant/" + profile) : digest("visitor/" + id + "/" + profile);
  if (!post && path.startsWith("/local/media/")) {
    check(member?.verified, "Войди по рабочей почте, чтобы скачать открытку", 401);
    const value = path.slice("/local/media/".length);
    const card = Number(value);
    check(/^\d+$/.test(value) && Number.isSafeInteger(card), "Открытка недоступна", 404);
    const row = await get("SELECT file FROM entries WHERE id=? AND author=? AND kind='cards' AND mime='image/jpeg'", card, author);
    check(row?.file, "Открытка недоступна", 404);
    return send(row.file, "image/jpeg");
  }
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
  if (post && path === "/local/entry" && b.kind === "answers") await db.lock("round/" + b.round, true);
  if (post && ["/local/entry", "/local/profile-city", "/local/story-like"].includes(path)) {
    await db.lock("author/" + author);
  }
  if (post && path === "/local/event" && b.name === "map") await db.lock("map/" + author);
  if (post && path === "/local/mail-status" && db.pg && visitor === id) {
    check(typeof b.job === "string" && /^[a-f0-9-]{36}$/.test(b.job));
    return send(await db.status(visitorHash, b.job));
  }
  const blocked = !!(await get("SELECT 1 FROM blocks WHERE author=?", author));
  const postingChat = post && path === "/local/entry" && b.kind === "chat";
  const chatBlocked = (path === "/local/state" || postingChat) &&
    !!(await get("SELECT 1 FROM blocks WHERE author=?", chatBlockKey(author)));
  if (post && path === "/local/account-code") {
    check(sendParticipantCode, "Подтверждение почты пока недоступно", 503);
    check(id === visitor, "Обновите страницу участника", 403);
    const email = string(b.email, 160, 3).toLowerCase();
    check(/^[\p{L}\p{N}._%+'-]+@[a-z\d.-]+\.[a-z]{2,}$/iu.test(email), "Проверьте адрес почты");
    check(
      allowedParticipantEmail(email),
      "Адрес отсутствует в списке разрешенных", 403,
    );
    const city = cityAt(b.city);
    check(b.city === undefined || Boolean(city));
    const info = {
      email, first: string(b.first, 40, 1), last: string(b.last, 40, 1),
      city: b.city ?? null, cityName: city ? cityName(city) : "",
      company: string(b.company, 120, 1),
      verified: true,
    };
    if (db.pg) check(key, "Нужен идентификатор команды");
    const replay = await db.previous?.(visitorHash, path, key, b);
    if (replay) return replay;
    await rate("account-mail", db.pg ? 3000 : 100, 60000);
    await rate("account-mail/" + digest(email), 1, 60000);
    const code = String(randomInt(100000, 1000000));
    const codeHash = digest(id + "/" + code);
    const expires = Date.now() + 600000;
    if (!db.pg) await run("DELETE FROM participant_codes WHERE expires<=?", Date.now());
    await run(`INSERT INTO participant_codes(visitor,code,profile,expires) VALUES(?,?,?,?)
      ON CONFLICT(visitor) DO UPDATE SET code=excluded.code,profile=excluded.profile,expires=excluded.expires,attempts=0`,
      visitorHash, codeHash, JSON.stringify(info), expires);
    if (db.pg) {
      const job = await db.enqueue({ visitor: visitorHash, codeHash, email, code, expires });
      return send({ ok: true, status: "queued", job }, undefined, 202);
    }
    try {
      await sendParticipantCode(email, code);
    } catch {
      await run("DELETE FROM participant_codes WHERE visitor=? AND code=?", visitorHash, codeHash);
      return send({ error: "Не удалось отправить код. Попробуйте позже." }, undefined, 503);
    }
    return send({ ok: true });
  }
  if (post && path === "/local/account-verify") {
    check(sendParticipantCode && id === visitor, "Подтверждение почты пока недоступно", 403);
    await rate("account-verify/" + visitorHash, 10, 60000);
    const attempt = await get("SELECT * FROM participant_codes WHERE visitor=? AND expires>?" + db.forUpdate, visitorHash, Date.now());
    check(attempt && attempt.attempts < 5, "Запросите новый код", 401);
    await run("UPDATE participant_codes SET attempts=attempts+1 WHERE visitor=?", visitorHash);
    const code = string(b.code, 6, 6);
    if (!timingSafeEqual(Buffer.from(attempt.code), Buffer.from(digest(id + "/" + code))))
      return send({ error: "Код не подошел" }, undefined, 401);
    const member = JSON.parse(attempt.profile);
    check(allowedParticipantEmail(member.email), "Адрес отсутствует в списке разрешенных", 403);
    if (cityAt(member.city)) await saveProfileCity(member.email, member.city);
    await run("DELETE FROM participant_codes WHERE visitor=?", visitorHash);
    const secret = token();
    const seconds = 7 * 86400;
    await run("DELETE FROM participant_sessions WHERE hash=?", memberHash);
    await run("INSERT INTO participant_sessions VALUES(?,?,?)", digest(secret), attempt.profile, Date.now() + seconds * 1000);
    setCookie("radioMember", secret, "/local", seconds);
    if (cookie("radioMember")) await db.emit?.("revoke:" + memberHash, {});
    return send({ member: await withProfileCity(member) });
  }
  if (post && path === "/local/account-logout") {
    await run("DELETE FROM participant_sessions WHERE hash=?", memberHash);
    if (cookie("radioMember")) await db.emit?.("revoke:" + memberHash, {});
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
      ? (await all(
           "SELECT id,kind,author,status,data FROM entries WHERE kind='chat' AND status='approved' ORDER BY id DESC LIMIT 100",
        ))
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
    const mine = publicOrigin && !member ? [] : (await all(
      "SELECT id,kind,status,data,author,(kind='cards' AND file IS NOT NULL AND mime='image/jpeg') AS has_media FROM entries WHERE author=? AND kind!='chat' ORDER BY id DESC",
      author,
    ))
      .map((row) => {
        const { id, kind, status, text, region, category, round, created, consent } = unpack(row);
        return {
          id,
          kind,
          status,
          text,
          region,
          category,
          round,
          created,
          ...(kind === "stories" ? { consent: consent === true } : {}),
          ...(kind === "cards" ? { hasMedia: Boolean(row.has_media) } : {}),
        };
      });
    const stories = (await all(
      `SELECT e.id,e.data,COUNT(l.author) AS likes,
        MAX(CASE WHEN l.author IN (?,?) THEN 1 ELSE 0 END) AS liked
        FROM entries e LEFT JOIN story_likes l ON l.story=e.id
        WHERE e.kind='stories' AND e.status='approved'
          AND ${db.sampleExpr("e.data")}
        GROUP BY e.id ORDER BY likes DESC,e.id DESC`,
      storyReader, visitorStoryReader,
    )).map((row) => {
      const story = unpack(row);
      const byline = [story.name, story.city].filter(Boolean).join(" · ");
      return [byline, story.text, Number(row.likes), story.id, story.category, !!row.liked];
    });
    const documents = (await all("SELECT kind FROM site_documents")).map((row) => row.kind);
    return send({ config: visible, phase: phaseAt(config), chat, blocked, chatBlocked, mine, stories, documents,
      member: member ? await withProfileCity(member) : null,
      stream: await context.stream(binding(id, member ? memberHash : "")) });
  }
  check(post && id === visitor, "Обновите страницу участника", 403);
  if (path === "/local/profile-city") {
    check(member, "Войдите с подтвержденной почтой", 401);
    check(cityAt(b.city), "Выберите город из списка");
    if (db.pg) {
      check(key, "Нужен идентификатор команды");
      const previous = await db.previous(author, path, key, b);
      if (previous) return previous;
    }
    await rate("profile-city/" + author, 30, 60000);
    await saveProfileCity(member.email, b.city);
    return send({ member: await withProfileCity(member) });
  }
  if (sendParticipantCode) check(member, "Войдите с подтвержденной почтой", 401);
  check(!blocked, "Редактор ограничил доступ к отправке", 403);
  if (postingChat) check(!chatBlocked, "Модератор ограничил отправку сообщений в чат", 403);
  if (db.pg && ["/local/entry", "/local/story-like", "/local/event"].includes(path)) {
    check(key, "Нужен идентификатор команды");
    const previous = await db.previous(path === "/local/story-like" ? storyReader : author, path, key, b);
    if (previous) return previous;
  }
  if (path === "/local/story-like") {
    check(Number.isSafeInteger(b.story) && typeof b.liked === "boolean");
    await db.lock("story/" + b.story);
    await rate("story-likes/" + storyReader, 120, 60000);
    if (!publicOrigin) validEmail();
    check(
      await get(`SELECT 1 FROM entries WHERE id=? AND kind='stories' AND status='approved'
        AND ${db.sampleExpr("data")}${db.forUpdate}`, b.story),
      "История недоступна для оценки",
      404,
    );
    if (b.liked) {
      if (storyReader !== visitorStoryReader) {
        await run("DELETE FROM story_likes WHERE story=? AND author=?", b.story, visitorStoryReader);
      }
      await run("INSERT INTO story_likes(story,author) VALUES(?,?) ON CONFLICT DO NOTHING", b.story, storyReader);
    } else {
      await run("DELETE FROM story_likes WHERE story=? AND author IN (?,?)", b.story, storyReader, visitorStoryReader);
    }
    await db.emit?.("public", { type: "likes", id: b.story, _reader: storyReader, liked: b.liked,
      count: Number((await get("SELECT count(*) AS n FROM story_likes WHERE story=?", b.story)).n) });
    return send({ ok: true });
  }
  await rate((path === "/local/event" ? "events/" : "participant/") + author, 200, 60000);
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
    if (b.name === "map" && await get("SELECT 1 FROM events WHERE author=? AND name='map'", author))
      return send({ ok: true });
    await run("INSERT INTO events VALUES(?,?,?,?)", author, b.name, value, Date.now());
    return send({ ok: true });
  }
  check(path === "/local/entry" && queues.includes(b.kind), "Заявка не распознана");
  const kind = b.kind,
    phase = phaseAt(config);
  validEmail();
  const email = profile;
  check(member || b.email, "Выберите рабочую почту");
  const currentProfile = member && await withProfileCity(member);
  const row = {
    author,
    kind,
    email,
    name: member ? member.first + " " + member.last : string(b.name, 150, 1),
    city: member ? currentProfile.cityName : string(b.city, 150, 1),
    created: Date.now(),
    text: string(b.text, kind === "answers" ? 40 : kind === "chat" ? 300 : 3000, kind === "greetings" ? 0 : 1),
    status: kind === "chat" ? "approved" : "pending",
    ...mediaOf(kind, b.media),
  };
  const mine = ["chat", "air", "greetings"].includes(kind) ? [] : (await all(
    "SELECT id,kind,author,status,data,rev FROM entries WHERE kind=? AND author=?" + db.forUpdate,
    kind,
    author,
  )).map(unpack);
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
    if (row.file) {
      // The author transaction lock also covers the quota check.
      const { bytes } = await get(
        "SELECT COALESCE(SUM(length(file)),0) AS bytes FROM entries WHERE kind='greetings' AND author=? AND file IS NOT NULL",
        author,
      );
      check(Number(bytes) + row.file.length <= 30 * 1024 * 1024,
        "Исчерпан лимит для аудиозаписей. Можно отправить текстовый привет.", 409);
    }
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
    const city = currentProfile
      ? cityAt(currentProfile.city)
      : Number.isSafeInteger(b.cityId)
        ? cityAt(b.cityId)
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
    check(!await get("SELECT draw FROM answer_rounds WHERE round=? AND draw IS NOT NULL", b.round),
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
    await run("UPDATE entries SET data=?,rev=rev+1 WHERE id=?", JSON.stringify(info), old.id);
    return send({ id: old.id });
  }
  return send({ id: await insert(row) });
}
