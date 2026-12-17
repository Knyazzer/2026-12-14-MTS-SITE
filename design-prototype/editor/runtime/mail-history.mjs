import { check, string } from "./common.mjs";

export function normalizeMailAddress(value) {
  if (typeof value !== "string") return null;
  const email = value.trim().toLowerCase();
  return email.length <= 160 && /^[\p{L}\p{N}._%+'-]+@[a-z\d.-]+\.[a-z]{2,}$/iu.test(email) ? email : null;
}

export function saveMailRequest(db, request, status, code) {
  const jobId = status < 400 ? request.jobId ?? null : null;
  const reason = request.reason ?? (status < 400 ? null :
    (typeof code === "string" && /^[A-Z0-9_]{2,64}$/.test(code) ? code :
      ({ 400: "validation", 403: "access_denied", 409: "conflict", 429: "rate_limit" }[status] ?? "service_error")));
  return db.run(`INSERT INTO mail_requests (id,email,operation,template,created,http_status,reason,job_id,job)
    VALUES (?,?,?,?,?,?,?,?,(SELECT mail_job_details(m) FROM mail_jobs m WHERE m.id=?))
    ON CONFLICT DO NOTHING`, request.id, request.email, request.operation, request.template,
  request.created, status, reason, jobId, jobId);
}

const pageNumber = (query) => {
  const page = query.get("page") ?? "1";
  check(/^[1-9]\d{0,7}$/.test(page), "Проверьте номер страницы");
  return Number(page);
};

const latestProvider = `SELECT status,at FROM mail_request_events e
  WHERE e.request_id=r.id AND e.source='provider'
  ORDER BY (status IN ('delivered','hard_bounced')) DESC, at DESC,
    array_position(ARRAY['accepted','sent','soft_bounced','delivered','hard_bounced'],status) DESC
  LIMIT 1`;
const currentStatus = `CASE WHEN r.id IS NULL THEN 'no_history'
  ELSE COALESCE(p.status,r.job->>'provider_status',
    CASE WHEN r.job->>'state'='sent' THEN 'accepted' ELSE r.job->>'state' END,
    CASE WHEN r.reason IS NOT NULL OR r.http_status>=400 THEN 'rejected' ELSE 'no_message' END) END`;
const statusGroup = `CASE WHEN status='delivered' THEN 'success'
  WHEN status IN ('failed','expired','rejected','soft_bounced','hard_bounced') THEN 'problem'
  WHEN status IN ('no_history','no_message') THEN 'none' ELSE 'pending' END`;
const orders = {
  recent: "created DESC NULLS LAST,email",
  email: "email",
  status: "array_position(ARRAY['problem','pending','success','none'],category),created DESC NULLS LAST,email",
};
const registrationOperations = "(r.template='register' OR r.operation='login')";
const registrationFilters = ["all", "pending", "problem", "sending"];

export async function registrationRequests(db, query) {
  if (!db.pg) return { managed: false, addresses: [] };
  const search = string(query.get("q") ?? "", 160).toLowerCase();
  check(!search.includes("\0"), "Проверьте запрос поиска");
  const filter = query.get("status") ?? "all";
  check(registrationFilters.includes(filter), "Проверьте фильтр заявок");
  const page = pageNumber(query);
  const now = Date.now();
  const size = 30;
  const { total, pages, current_page, addresses } = await db.get(`WITH latest AS (
    SELECT DISTINCT ON (r.email) r.*
    FROM mail_requests r
    WHERE ${registrationOperations} AND r.email LIKE ? ESCAPE '!'
      AND NOT EXISTS (SELECT 1 FROM participant_accounts a WHERE a.email=r.email)
    ORDER BY r.email,(r.operation='resend' AND r.job_id IS NULL AND r.reason IS NULL
      AND COALESCE(r.http_status,500)<400),r.created DESC,r.id DESC
  ), states AS (
    SELECT r.email,r.operation,r.id,COALESCE(r.reason,r.job->>'reason') AS reason,${currentStatus} AS mail_status,
      greatest(r.created, (r.job->>'finished_at')::bigint, p.at) AS updated,
      COALESCE(j.expires, active.expires) AS expires,
      active.expires AS active_expires
    FROM latest r
    LEFT JOIN mail_jobs j ON j.id=r.job_id
    LEFT JOIN LATERAL (
      SELECT max(expires) AS expires FROM participant_auth_actions a
      WHERE a.email=r.email AND a.purpose='register' AND a.expires>?
    ) active ON true
    LEFT JOIN LATERAL (${latestProvider}) p ON true
  ), statuses AS (
    SELECT email,id,operation,CASE
        WHEN operation='login' THEN 'login_failed'
        WHEN mail_status='delivered' AND active_expires IS NOT NULL AND COALESCE(expires,0)>?
          THEN 'awaiting_confirmation'
        WHEN mail_status IN ('accepted','sent','delivered','expired') AND active_expires IS NULL
          AND reason IS DISTINCT FROM 'replaced' THEN 'link_expired'
        ELSE mail_status END AS status,
      CASE WHEN active_expires IS NULL AND expires<=? AND mail_status IN ('accepted','sent','delivered','expired')
        THEN greatest(updated,expires) ELSE updated END AS updated
    FROM states
  ), filtered AS (
    SELECT * FROM statuses WHERE ?='all' OR CASE
      WHEN status IN ('awaiting_confirmation','delivered') THEN 'pending'
      WHEN status IN ('failed','expired','rejected','soft_bounced','hard_bounced','link_expired','login_failed')
        THEN 'problem' ELSE 'sending' END = ?
  ), counts AS (
    SELECT count(*)::integer AS total,
      greatest(1,ceil(count(*)::numeric / ${size})::integer) AS pages FROM filtered
  ), chosen AS (
    SELECT email,id,operation,status,updated FROM filtered ORDER BY updated DESC,email
    LIMIT ${size} OFFSET (SELECT (least(pages,?::integer)-1)*${size} FROM counts)
  )
  SELECT total,pages,least(pages,?::integer) AS current_page,
    COALESCE((SELECT jsonb_agg(to_jsonb(chosen)) FROM chosen),'[]'::jsonb) AS addresses FROM counts`,
  "%" + search.replace(/[!%_]/g, "!$&") + "%", now, now, now, filter, filter, page, page);
  return { managed: true, total, pages, page: current_page, addresses };
}

export async function mailAddresses(db, query, deliveryTracking) {
  if (!db.pg) return { managed: false, addresses: [] };
  const q = string(query.get("q") ?? "", 160).toLowerCase();
  check(!q.includes("\0"), "Проверьте запрос поиска");
  const search = "%" + q.replace(/[!%_]/g, "!$&") + "%";
  const filter = query.get("status") ?? "all";
  const sort = query.get("sort") ?? "recent";
  check(["all", "success", "problem", "pending", "none"].includes(filter) && Object.hasOwn(orders, sort),
    "Проверьте фильтр и сортировку");
  const size = 30;
  const page = pageNumber(query);
  const { total, pages, current_page, addresses } = await db.get(`WITH latest AS (
    SELECT DISTINCT ON (email) * FROM mail_requests
    WHERE email LIKE ? ESCAPE '!' ORDER BY email,created DESC,id DESC
  ), addresses AS (
    SELECT email FROM latest
    UNION SELECT email FROM participant_accounts WHERE email LIKE ? ESCAPE '!'
    UNION SELECT email FROM participant_auth_actions WHERE email LIKE ? ESCAPE '!'
  ), statuses AS (
    SELECT a.email,r.created,${currentStatus} AS status
    FROM addresses a LEFT JOIN latest r ON r.email=a.email
    LEFT JOIN LATERAL (${latestProvider}) p ON true
  ), matched AS (
    SELECT *, ${statusGroup} AS category FROM statuses
  ), filtered AS (
    SELECT * FROM matched WHERE (?='all' OR category=?)
  ), counts AS (
    SELECT count(*)::integer AS total,
      greatest(1,ceil(count(*)::numeric / ${size})::integer) AS pages FROM filtered
  ), chosen AS (
    SELECT email,status,category FROM filtered ORDER BY ${orders[sort]}
    LIMIT ${size} OFFSET (SELECT (least(pages,?::integer)-1)*${size} FROM counts)
  )
  SELECT total,pages,least(pages,?::integer) AS current_page,
    COALESCE((SELECT jsonb_agg(to_jsonb(chosen)) FROM chosen),'[]'::jsonb) AS addresses FROM counts`,
  search, search, search, filter, filter, page, page);
  return { managed: true, deliveryTracking, total, pages, page: current_page, addresses };
}

export async function mailAddressHistory(db, query, registration = false) {
  if (!db.pg) return { managed: false, requests: [] };
  const email = normalizeMailAddress(query.get("email"));
  check(email, "Проверьте адрес почты");
  const size = 15;
  const account = await db.get("SELECT registered_at FROM participant_accounts WHERE email=?", email);
  const scope = registration ? ` AND ${registrationOperations}` : "";
  const { total } = await db.get(`SELECT count(*)::integer AS total FROM mail_requests r WHERE email=?${scope}`, email);
  const pages = Math.max(1, Math.ceil(total / size));
  const page = Math.min(pageNumber(query), pages);
  const requests = await db.all(`SELECT r.id,r.operation,r.template,r.created,r.http_status,r.reason,r.job,j.expires,
      ${currentStatus} AS status,
      COALESCE((SELECT jsonb_agg(jsonb_build_object('source',e.source,'status',e.status,'at',e.at,
        'attempt',e.attempt,'reason',e.reason,'smtp',e.smtp) ORDER BY e.at,e.source DESC,
        array_position(ARRAY['queued','accepted','sent','soft_bounced','delivered','hard_bounced','failed','expired'],e.status))
        FROM mail_request_events e WHERE e.request_id=r.id),'[]'::jsonb) AS timeline
    FROM mail_requests r LEFT JOIN LATERAL (${latestProvider}) p ON true
    LEFT JOIN mail_jobs j ON j.id=r.job_id
    WHERE r.email=?${scope} ORDER BY r.created DESC,r.id DESC LIMIT ? OFFSET ?`, email, size, (page - 1) * size);
  const active = registration && await db.get(`SELECT expires FROM participant_auth_actions
      WHERE email=? AND purpose='register' AND expires>? ORDER BY expires DESC LIMIT 1`, email, Date.now());
  return { managed: true, email, registered: Boolean(account), registeredAt: account?.registered_at ?? null,
    ...(registration ? { activeExpires: active?.expires ?? null } : {}), requests, total, page, pages };
}

export async function saveProviderEvents(db, updates) {
  const payload = JSON.stringify(updates);
  const incoming = `SELECT * FROM jsonb_to_recordset(?::jsonb)
    AS event(local_id uuid,job_id text,email text,status text,at bigint,reason text,smtp integer)`;
  // A signed provider receipt can supply the address for an old job matched by its provider ID.
  await db.run(`WITH incoming AS (${incoming})
    INSERT INTO mail_requests(id,email,operation,template,created,job_id,job)
    SELECT DISTINCT ON (m.id) COALESCE(m.request_id,m.id),e.email,'archived',m.template,
      m.created,m.id,mail_job_details(m)
    FROM incoming e JOIN mail_jobs m ON m.provider_job_id=e.job_id
    WHERE e.email IS NOT NULL AND m.template<>'legacy' AND e.at>=m.created-1000
    ORDER BY m.id,e.at DESC,e.email
    ON CONFLICT DO NOTHING`, payload);
  // Keep each observed milestone even if an earlier callback arrives after delivery.
  await db.run(`WITH incoming AS (${incoming})
    INSERT INTO mail_request_events(request_id,source,status,at,reason,smtp)
    SELECT r.id,'provider',e.status,e.at,e.reason,e.smtp
    FROM incoming e JOIN mail_requests r ON r.job->>'provider_job_id'=e.job_id
    WHERE e.at>=COALESCE((r.job->>'created')::bigint,r.created)-1000
      AND (e.email IS NULL OR e.email=r.email)
    ON CONFLICT DO NOTHING`, payload);
}
