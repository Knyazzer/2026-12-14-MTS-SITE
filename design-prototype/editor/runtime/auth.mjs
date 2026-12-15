import { digest, list } from "./common.mjs";

export function readCookie(headers, name) {
  return headers.cookie?.split(/;\s*/).find((v) => v.startsWith(name + "="))?.slice(name.length + 1) || "";
}

export const allowed = (config, email) =>
  list(config.domains).includes(email.split("@")[1]) || list(config.allowed).includes(email);
export const binding = (...parts) => digest(["stream", ...parts].join("/"));

export async function authenticate(pool, headers, admin, accounts) {
  if (admin) {
    const sid = digest(readCookie(headers, "radioEditor"));
    const { rows } = await pool.query("SELECT expires FROM sessions WHERE hash=$1 AND expires>$2", [sid, Date.now()]);
    return rows.length ? { admin: true, binding: binding(sid), memberHash: sid, expires: Number(rows[0].expires) } : null;
  }
  const id = readCookie(headers, "radioVisitor");
  if (!/^[a-f0-9]{64}$/.test(id)) return null;
  const memberHash = digest(readCookie(headers, "radioMember"));
  let account;
  if (accounts && readCookie(headers, "radioMember")) {
    const { rows } = await pool.query(
      "SELECT profile,expires,data FROM participant_sessions CROSS JOIN settings WHERE hash=$1 AND expires>$2 AND id=1",
      [memberHash, Date.now()]);
    account = rows[0];
    if (account && !allowed(JSON.parse(account.data), JSON.parse(account.profile).email)) account = null;
  }
  const email = account && JSON.parse(account.profile).email;
  return {
    binding: binding(id, account ? memberHash : ""),
    author: email ? digest("participant/" + email) : null,
    reader: email ? digest("story-like/" + email) : digest("story-reader/" + id),
    memberHash: account ? memberHash : null,
    expires: account ? Number(account.expires) : null,
    admin: false, canParticipate: Boolean(account) || !accounts,
  };
}
