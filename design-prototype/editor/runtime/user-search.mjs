import { profileCities, profileCityAt } from "../profile-cities.mjs";
import { check, string } from "./common.mjs";

const pageSize = 50;
const roles = new Map([
  ["администратор", "администратор"], ["админ", "администратор"], ["admin", "администратор"],
  ["участник", "участник"], ["participant", "участник"],
]);
const fixedCities = profileCities.map(({ name }) => name);
const fromAccounts = `FROM participant_accounts a
  LEFT JOIN participant_cities c ON c.email=a.email
  LEFT JOIN participant_admins r ON r.email=a.email`;
const accountColumns = "a.email,a.profile,a.consent_at,c.city AS saved_city,r.granted_by";
const textFields = ["email_key", "first_key", "last_key", "company_key", "city_key", "role_key"];

export function foldUserSearch(value) {
  return value == null ? "" : String(value).toLowerCase().replaceAll("ё", "е");
}

function searchTerm(input) {
  const role = roles.get(input);
  const value = role ?? input.replace(/^@(?=.)/, "");
  const kind = role ? "role"
    : /^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}$/.test(value) ? "domain"
    : input.startsWith("@") && input.length > 1 ? "domainPart" : "text";
  const literal = value.replace(/[!%_]/g, "!$&");
  return { kind, value, prefix: literal + "%", partial: "%" + literal + "%" };
}

function searchQuery(pg) {
  const profileField = (field) => pg ? `(a.profile::jsonb->>'${field}')` : `json_extract(a.profile,'$.${field}')`;
  // PostgreSQL's lowercase behavior depends on its locale. Fold Cyrillic explicitly on both stores.
  const fold = (expr) => pg
    ? `replace(lower(translate(coalesce(${expr},''),'АБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯ','абвгдеежзийклмнопрстуфхцчшщъыьэюя')),'ё','е')`
    : `user_search_fold(${expr})`;
  const domain = pg ? "split_part(a.email,'@',2)" : "substr(a.email,instr(a.email,'@')+1)";
  const profileCity = pg ? `CASE WHEN jsonb_typeof(a.profile::jsonb->'city')='number' THEN ${profileField("city")} END`
    : `CASE WHEN json_type(a.profile,'$.city')='integer' THEN CAST(${profileField("city")} AS TEXT) END`;
  const cityNames = pg
    ? "SELECT CAST(n-1 AS TEXT) AS id,name FROM jsonb_array_elements_text(?::jsonb) WITH ORDINALITY AS cities(name,n)"
    : "SELECT CAST(key AS TEXT) AS id,value AS name FROM json_each(?)";
  const admins = pg ? "SELECT value FROM jsonb_array_elements_text(?::jsonb)" : "SELECT value FROM json_each(?)";
  const terms = pg
    ? "SELECT * FROM jsonb_to_recordset(?::jsonb) AS t(kind text,value text,prefix text,partial text)"
    : `SELECT value->>'kind' AS kind,value->>'value' AS value,
        value->>'prefix' AS prefix,value->>'partial' AS partial FROM json_each(?)`;
  const like = (column, pattern) => `f.${column} LIKE t.${pattern} ESCAPE '!'`;
  const anyLike = (pattern) => textFields.map((key) => like(key, pattern)).join(" OR ");
  return `WITH city_names AS MATERIALIZED (${cityNames}), initial_admins AS (${admins}), terms AS (${terms}),
    fields AS MATERIALIZED (
      SELECT ${accountColumns},${fold("a.email")} AS email_key,${fold(domain)} AS domain_key,
        ${fold(profileField("first"))} AS first_key,${fold(profileField("last"))} AS last_key,
        ${fold(profileField("company"))} AS company_key,
        ${fold(`coalesce(city_names.name,${profileField("cityName")})`)} AS city_key,
        CASE WHEN r.email IS NOT NULL OR a.email IN (SELECT value FROM initial_admins)
             THEN 'администратор' ELSE 'участник' END AS role_key
      ${fromAccounts}
      LEFT JOIN city_names ON city_names.id=coalesce(CAST(c.city AS TEXT),${profileCity})
    ), scores AS (
      SELECT f.email, CASE
        WHEN t.kind='role' THEN CASE WHEN f.role_key=t.value THEN 3 ELSE 0 END
        WHEN t.kind='domain' THEN CASE WHEN f.domain_key=t.value THEN 3 ELSE 0 END
        WHEN t.kind='domainPart' THEN CASE WHEN f.domain_key=t.value THEN 3
          WHEN ${like("domain_key", "prefix")} THEN 2 WHEN ${like("domain_key", "partial")} THEN 1 ELSE 0 END
        WHEN t.value IN (${textFields.join(",")}) THEN 3
        WHEN ${anyLike("prefix")} THEN 2
        WHEN ${anyLike("partial")} THEN 1
        ELSE 0 END AS score
      FROM fields f CROSS JOIN terms t
    ), matches AS (
      SELECT email,COUNT(CASE WHEN score=3 THEN 1 END) AS exact,
        COUNT(CASE WHEN score=2 THEN 1 END) AS prefix
      FROM scores
      WHERE score>0 GROUP BY email HAVING COUNT(*)=(SELECT COUNT(*) FROM terms)
    )`;
}

export async function listUsers(db, query, foreignCities, initialAdmins, actorEmail) {
  const requestedPage = query.get("page") ?? "1";
  check(/^[1-9]\d{0,8}$/.test(requestedPage), "Проверьте номер страницы");
  const term = foldUserSearch(string(query.get("q") ?? "", 160));
  check(!term.includes("\0"), "Проверьте запрос поиска");
  const words = [...new Set(term.split(/\s+/).filter(Boolean))];
  const searching = words.length > 0;
  const cte = searching ? searchQuery(db.pg) : "";
  const params = searching ? [
    JSON.stringify([...fixedCities, ...(foreignCities ?? []).map(([name]) => name)]),
    JSON.stringify([...initialAdmins]),
    JSON.stringify(words.map(searchTerm)),
  ] : [];
  const { count } = await db.get(searching
    ? `${cte} SELECT COUNT(*) AS count FROM matches`
    : "SELECT COUNT(*) AS count FROM participant_accounts", ...params);
  const total = Number(count);
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(Number(requestedPage), pages);
  const rows = total ? await db.all(searching
    ? `${cte} SELECT f.email,f.profile,f.consent_at,f.saved_city,f.granted_by
       FROM matches m JOIN fields f USING(email)
       ORDER BY m.exact DESC,m.prefix DESC,f.last_key,f.first_key,f.email LIMIT ? OFFSET ?`
    : `SELECT ${accountColumns} ${fromAccounts} ORDER BY a.email LIMIT ? OFFSET ?`,
  ...params, pageSize, (page - 1) * pageSize) : [];
  const users = rows.map((row) => {
    const { first, last, company, city, cityName } = JSON.parse(row.profile);
    const currentCity = profileCityAt(row.saved_city ?? city, foreignCities);
    const initial = initialAdmins.has(row.email);
    return {
      email: row.email,
      name: [first, last].join(" ").trim(),
      company: company ?? "",
      city: currentCity?.name ?? cityName ?? "",
      migrated: row.consent_at === null,
      admin: initial || Boolean(row.granted_by),
      canRevokeAdmin: !initial && row.granted_by === actorEmail,
    };
  });
  return { users, total, page, pages };
}
