function companyKey(name) {
  return name.normalize("NFKC").toLowerCase().replaceAll("ё", "е")
    .replace(/[«»"“”„]/g, "").replace(/[-‐‑–—]+/g, " ").replace(/\s+/g, " ").trim();
}

// Historical registrations included a free-text company field.
const aliases = new Map([
  ["ПАО «МТС»", ["МТС"]],
  ["АО «РТК»", ["РТК"]],
  ["ПАО «МТС-Банк»", ["МТС Банк"]],
  ["МТС Веб Сервисы (МВС / MWS)", ["МВС", "ООО МВС", "MWS", "ООО MWS",
    "МТС Веб Сервисы", "ООО МТС Веб Сервисы", "МТС Web Services", "ООО МВС ОБЛАЧНЫЕ РЕШЕНИЯ"]],
  ["АО «МТТ»", ["МТТ"]],
  ["ПАО «МГТС»", ["МГТС"]],
  ["АО «Гольфстрим»", ["Гольфстрим", "ООО Гольфстрим Охранные Системы"]],
  ["СпецПерсонал", ["ООО СпецПерсонал"]],
  ["КИОН", ["ООО КИОН"]],
  ["М-Финанс", ["ООО МКК М-Финанс"]],
].flatMap(([name, variants]) => [name, ...variants].map(variant => [companyKey(variant), name])));

export async function registrationStatistics(db) {
  const field = db.pg ? "profile::jsonb->>'company'" : "json_extract(profile,'$.company')";
  const rows = await db.all(`SELECT ${field} AS company,COUNT(*) AS n,
    COUNT(*)-COUNT(consent_at) AS migrated FROM participant_accounts GROUP BY ${field}`);
  const groups = new Map();
  let registered = 0, migrated = 0;
  for (const row of rows) {
    const raw = String(row.company ?? "").trim().replace(/\s+/g, " ");
    const key = companyKey(raw);
    const name = aliases.get(key) ?? (raw || "Компания не указана");
    const groupKey = companyKey(name);
    const group = groups.get(groupKey) ?? { company: name, count: 0 };
    group.count += Number(row.n);
    groups.set(groupKey, group);
    registered += Number(row.n);
    migrated += Number(row.migrated);
  }
  const companies = [...groups.values()].sort((a, b) => b.count - a.count || a.company.localeCompare(b.company, "ru"));
  return { registered, migrated, companies };
}
