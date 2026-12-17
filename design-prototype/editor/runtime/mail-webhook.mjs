import { createHash, timingSafeEqual } from "node:crypto";
import { check } from "./common.mjs";
import { uniSenderJobId } from "./unisender.mjs";
import { normalizeMailAddress, saveProviderEvents } from "./mail-history.mjs";

export const mailWebhookPath = "/callbacks/unisender";
const uuid = "[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}";
const messageId = new RegExp("^<(" + uuid + ")@[a-z0-9.-]+>$", "i");
const statuses = ["accepted", "sent", "soft_bounced", "delivered", "hard_bounced"];
const deliveryReasons = new Set([
  "ok_accepted", "ok_sent", "ok_delivered", "err_user_unknown", "err_user_inactive", "err_will_retry",
  "err_mailbox_discarded", "err_mailbox_full", "err_spam_rejected", "err_blacklisted", "err_too_large",
  "err_unsubscribed", "err_unreachable", "err_skip_letter", "err_domain_inactive", "err_destination_misconfigured",
  "err_delivery_failed", "err_spam_skipped", "err_lost", "err_no_dns", "err_no_smtp", "err_giveup", "err_internal",
]);

export function parseDeliveryEvent(data) {
  if (typeof data?.job_id !== "string" || !uniSenderJobId.test(data.job_id) || !statuses.includes(data.status)) return null;
  if (typeof data.event_time !== "string" || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(data.event_time)) return null;
  const at = Date.parse(data.event_time.replace(" ", "T") + "Z");
  if (!Number.isSafeInteger(at) || at > Date.now() + 300000) return null;
  const localId = typeof data.metadata?.mts_message_id === "string" ? messageId.exec(data.metadata.mts_message_id)?.[1] : null;
  const detail = data.delivery_info?.delivery_status;
  const reply = typeof data.delivery_info?.destination_response === "string"
    ? /^\s*([245]\d\d)(?:\s|$|-)/.exec(data.delivery_info.destination_response)?.[1] : null;
  return { local_id: localId, job_id: data.job_id, email: normalizeMailAddress(data.email), status: data.status, at,
    reason: deliveryReasons.has(detail) ? detail : null, smtp: reply ? Number(reply) : null };
}

export function readMailDelivery(bytes, secret) {
  const raw = bytes.toString("utf8");
  let payload;
  try { payload = JSON.parse(raw); } catch { check(false, "Некорректное уведомление"); }
  const auth = payload?.auth;
  check(typeof auth === "string" && /^[a-f0-9]{32}$/i.test(auth), "Подпись уведомления не подтверждена", 403);
  // UniSender signs the exact JSON serialization after replacing the auth value with the API key.
  const unsigned = raw.replace(/("auth"\s*:\s*")([a-f0-9]{32})(")/i, (match, prefix, value, suffix) =>
    value === auth ? prefix + JSON.stringify(secret).slice(1, -1) + suffix : match);
  const expected = createHash("md5").update(unsigned, "utf8").digest();
  check(unsigned !== raw && timingSafeEqual(Buffer.from(auth, "hex"), expected), "Подпись уведомления не подтверждена", 403);
  const groups = payload.events_by_user;
  check(Array.isArray(groups) && groups.length === 1 && Array.isArray(groups[0]?.events), "Некорректное уведомление");
  return groups[0].events.flatMap((event) => {
    if (event?.event_name !== "transactional_email_status") return [];
    const delivery = parseDeliveryEvent(event.event_data);
    return delivery ? [delivery] : [];
  });
}

export async function applyMailDelivery(db, updates) {
  if (!updates.length) return [];
  const changes = await db.all(`WITH incoming AS (
      SELECT * FROM jsonb_to_recordset(?::jsonb) AS event(local_id uuid, job_id text, email text, status text, at bigint, reason text, smtp integer)
    ), latest AS (
      SELECT DISTINCT ON (m.id) m.id, e.job_id, e.status, e.at, e.reason, e.smtp
      FROM incoming e JOIN mail_jobs m ON m.provider_job_id=e.job_id
        OR (m.id=e.local_id AND m.provider_job_id IS NULL AND m.state IN ('sending','sent','failed'))
      LEFT JOIN mail_requests r ON r.job_id=m.id
      WHERE m.template<>'legacy' AND e.at >= m.created - 1000
        AND (e.email IS NULL OR r.email IS NULL OR r.email=e.email)
        AND (m.provider_at IS NULL OR e.at>=m.provider_at)
        AND (m.provider_status IS NULL OR array_position(ARRAY['accepted','sent','soft_bounced','delivered','hard_bounced'],e.status)
          >= array_position(ARRAY['accepted','sent','soft_bounced','delivered','hard_bounced'],m.provider_status))
      ORDER BY m.id, array_position(ARRAY['accepted','sent','soft_bounced','delivered','hard_bounced'],e.status) DESC, e.at DESC
    )
    UPDATE mail_jobs m SET provider_job_id=e.job_id,provider_status=e.status,provider_at=e.at,
      provider_reason=e.reason,recipient_smtp_code=e.smtp
    FROM latest e WHERE m.id=e.id AND (m.provider_job_id IS NULL OR m.provider_job_id=e.job_id)
      AND (m.provider_at IS NULL OR e.at>=m.provider_at)
      AND (m.provider_status IS NULL OR array_position(ARRAY['accepted','sent','soft_bounced','delivered','hard_bounced'],e.status)
        >= array_position(ARRAY['accepted','sent','soft_bounced','delivered','hard_bounced'],m.provider_status))
      AND (m.provider_status,m.provider_at) IS DISTINCT FROM (e.status,e.at)
    RETURNING m.id,m.request_id,m.template,m.created,m.provider_job_id,m.provider_status,m.provider_reason,m.provider_at,m.recipient_smtp_code`,
  JSON.stringify(updates));
  await saveProviderEvents(db, updates);
  return changes;
}
