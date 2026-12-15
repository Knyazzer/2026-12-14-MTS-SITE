import { keyFor } from "./shared.mjs";

export const answerRounds = [8, 9, 10, 11];

export function eligibleAnswers(rows, round, answer) {
  const key = keyFor(answer ?? "");
  const people = new Map();
  for (const row of rows) {
    if (
      !key || row.kind !== "answers" || row.round !== round || row.status === "rejected" ||
      row.sample || row.verified !== true || keyFor(row.text) !== key || !row.email ||
      !row.first || !row.last
    ) continue;
    const email = row.email.trim().toLowerCase();
    if (!people.has(email) || row.id < people.get(email).answerId) {
      people.set(email, { first: row.first, last: row.last, email, answerId: row.id });
    }
  }
  return [...people.keys()].sort().map((email) => people.get(email));
}

export const answerSnapshot = (round, correct, candidates) => JSON.stringify({ round, correct, candidates });

export function summarizeDraw(draw) {
  if (!draw) return null;
  const { candidates, ...data } = draw;
  return { ...data, count: candidates.length, winner: candidates[draw.winnerIndex] };
}
