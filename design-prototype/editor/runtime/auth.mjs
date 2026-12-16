import { check, digest, list } from "./common.mjs";

export function readCookie(headers, name) {
  return headers.cookie?.split(/;\s*/).find((v) => v.startsWith(name + "="))?.slice(name.length + 1) || "";
}

export const allowed = (config, email) =>
  list(config.domains).includes(email.split("@")[1]) || list(config.allowed).includes(email);
export const binding = (...parts) => digest(["stream", ...parts].join("/"));
export const participantAuthor = (email) => digest("participant/" + email);
export const adminRevocation = (email) => "revoke-admin:" + participantAuthor(email);

export function writeMemberCookie(setCookie, secret = "", seconds = 0) {
  setCookie("radioMember", "", "/local", 0);
  setCookie("radioMember", secret, "/", seconds);
}

export function configuredAdmins(value = "") {
  const emails = new Set(list(value));
  check([...emails].every((email) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)), "Проверьте MTS_ADMIN_EMAILS");
  return emails;
}

function memberProfile(session, config) {
  const member = session && JSON.parse(session.profile);
  return member?.verified === true && allowed(config, member.email) ? member : null;
}

export async function readMemberSession(get, secret, config) {
  if (!/^[a-f0-9]{64}$/.test(secret)) return null;
  const hash = digest(secret);
  const session = await get("SELECT profile,expires FROM participant_sessions WHERE hash=? AND expires>?", hash, Date.now());
  const member = memberProfile(session, config);
  return member ? { member, hash, expires: Number(session.expires) } : null;
}

export async function hasAdminRole(get, email, initialAdmins) {
  const account = await get(`SELECT r.granted_by FROM participant_accounts a
    LEFT JOIN participant_admins r ON r.email=a.email WHERE a.email=?`, email);
  return Boolean(account && (initialAdmins.has(email) || account.granted_by));
}

export async function readAdminSession(get, secret, config, initialAdmins) {
  const session = await readMemberSession(get, secret, config);
  return session && await hasAdminRole(get, session.member.email, initialAdmins) ? session : null;
}

export async function authenticate(get, headers, admin, accounts, initialAdmins) {
  const id = readCookie(headers, "radioVisitor");
  if (!admin && !/^[a-f0-9]{64}$/.test(id)) return null;
  const secret = readCookie(headers, "radioMember");
  const memberHash = digest(secret);
  // Capture the cursor before checking the role so a subsequent revocation is replayed.
  const cursor = admin && /^[a-f0-9]{64}$/.test(secret)
    ? Number((await get("SELECT cursor FROM runtime_state WHERE id=1")).cursor) : null;
  const session = (admin || accounts) && /^[a-f0-9]{64}$/.test(secret) ? await get(
    "SELECT profile,expires,data FROM participant_sessions CROSS JOIN settings WHERE hash=? AND expires>? AND id=1",
    memberHash, Date.now(),
  ) : null;
  const member = session && memberProfile(session, JSON.parse(session.data));
  const email = member?.email;
  if (admin) {
    if (!member || !await hasAdminRole(get, email, initialAdmins)) return null;
    return { admin: true, binding: binding("admin", memberHash), memberHash, expires: Number(session.expires),
      revocation: adminRevocation(email), cursor };
  }
  return {
    binding: binding(id, member ? memberHash : ""),
    author: email ? participantAuthor(email) : null,
    reader: email ? digest("story-like/" + email) : digest("story-reader/" + id),
    memberHash: member ? memberHash : null,
    expires: member ? Number(session.expires) : null,
    admin: false, canParticipate: Boolean(member) || !accounts,
  };
}
