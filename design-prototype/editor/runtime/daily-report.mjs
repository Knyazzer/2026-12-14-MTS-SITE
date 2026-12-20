import { dailyColumns } from "../daily-report.mjs";
import { participantAuthor } from "./auth.mjs";
import { check } from "./common.mjs";

export async function dailyReport(db, date) {
  const start = Date.parse(date + "T00:00:00+03:00");
  check(/^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(start) &&
    new Date(start + 3 * 3600000).toISOString().slice(0, 10) === date, "Проверьте дату");
  const end = start + 86400000;
  const accounts = await db.all(`SELECT email,profile,registered_at FROM participant_accounts
    WHERE registered_at<? OR (registered_at IS NULL AND (consent_at IS NULL OR consent_at<?)) ORDER BY email`, end, end);
  const indexed = new Map(accounts.map(({ email, profile, registered_at }) => {
    const { first, last } = JSON.parse(profile);
    return [participantAuthor(email), {
      email, name: [first, last].filter(Boolean).join(" "),
      registrationDateKnown: registered_at !== null,
      registered: registered_at !== null && Number(registered_at) >= start,
      counts: Object.fromEntries(dailyColumns.map(([key]) => [key, 0])),
    }];
  }));
  const events = await db.all(`SELECT author,name,value,COUNT(*) AS n FROM events
    WHERE created>=? AND created<? AND name NOT IN ('adventReset','cardLimitReset','map') GROUP BY author,name,value`, start, end);
  function add(author, key, count) {
    const user = indexed.get(author);
    if (user && Object.hasOwn(user.counts, key)) user.counts[key] += Number(count);
  }
  for (const { author, name, value, n } of events) {
    if (name === "doorOpen") {
      add(author, "opened", 1);
      if (value === "12") add(author, "final", 1);
    } else {
      add(author, name === "forecastCategory" ? "forecast" : name, n);
    }
  }
  const created = db.pg ? "(data::jsonb->>'created')::bigint" : "json_extract(data,'$.created')";
  const submissions = await db.all(`SELECT author,kind,${db.roundExpr} AS round,COUNT(*) AS n FROM entries
    WHERE ${created}>=? AND ${created}<? AND ${db.sampleExpr("data")}
      AND kind IN ('tracks','stories','cards','traditions','answers','chat')
    GROUP BY author,kind,${db.roundExpr}`, start, end);
  for (const { author, kind, round, n } of submissions) {
    add(author, kind === "answers" ? "answer" + round : kind, n);
  }
  const votes = await db.all("SELECT author FROM map_votes WHERE created>=? AND created<?", start, end);
  for (const { author } of votes) add(author, "map", 1);
  const users = [...indexed.values()].map(user => ({
    ...user, active: Object.values(user.counts).some(Boolean),
  }));
  const totals = Object.fromEntries(dailyColumns.map(([key]) => [
    key, users.reduce((sum, user) => sum + user.counts[key], 0),
  ]));
  return { date, users, totals, active: users.filter(user => user.active).length,
    registered: users.filter(user => user.registered).length,
    unknownRegistrations: users.filter(user => !user.registrationDateKnown).length };
}
