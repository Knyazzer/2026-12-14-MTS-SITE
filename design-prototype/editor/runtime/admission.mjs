import { check, digest } from "./common.mjs";

// Separate capacity for large bodies, analytics, login, snapshots and business writes.
// Shed excess work before opening a database transaction or buffering a request body.
export function admission(metrics) {
  const capacity = { uploads: 3, cardUploads: 8, media: 12, events: 8, mailCallbacks: 4,
    accounts: 12, passwords: 4, commands: 96, editor: 8, reads: 160 };
  const counts = {};
  return (req) => {
    const path = req.url;
    const lane = /^\/(?:local|admin)\/media\//.test(path) || path.startsWith("/local/card-generation/image?") ? "media"
      : path === "/local/card-generation" && req.method === "POST" ? "cardUploads"
      : path.startsWith("/admin/") ? "editor" : ["/local/event", "/local/telemetry"].includes(path) ? "events"
      : path === "/callbacks/unisender" ? "mailCallbacks"
      : /^\/local\/account-(?:login|complete|reset|change)$/.test(path) ? "passwords"
      : path.startsWith("/local/account-") || path === "/local/mail-status" ? "accounts" : path === "/local/state" ? "reads"
      : path === "/local/entry" && !(Number(req.headers["content-length"]) <= 80000) ? "uploads" : "commands";
    counts[lane] ??= 0;
    if (counts[lane] >= capacity[lane]) {
      metrics?.inc("rejected_" + lane);
      throw Object.assign(Error("Сервис занят. Повторите позже"), { http: 503, publicCode: "ADMISSION_BUSY" });
    }
    counts[lane]++;
    return () => counts[lane]--;
  };
}

const increment = `
local hits = redis.call('INCR', KEYS[1])
if hits == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end
return hits`;

const reserveMail = `
local wait = math.max(0, redis.call('PTTL', KEYS[1]))
for i = 2, 3 do
  if tonumber(redis.call('GET', KEYS[i]) or '0') >= 5 then
    local ttl = redis.call('PTTL', KEYS[i])
    if ttl < 0 then redis.call('PEXPIRE', KEYS[i], 3600000); ttl = 3600000 end
    wait = math.max(wait, ttl)
  end
end
if wait > 0 then return wait end
redis.call('SET', KEYS[1], '1', 'PX', 60000)
for i = 2, 3 do
  if redis.call('INCR', KEYS[i]) == 1 then redis.call('PEXPIRE', KEYS[i], 3600000) end
end
return 0`;

export function limiter(redis, metrics) {
  const name = (key) => "mts:rate:" + digest(key);
  return {
    async mailRate(address, device) {
      try {
        return Math.ceil(Number(await redis.eval(reserveMail, 3, name("mail-cooldown/" + address),
          name("mail-address/" + address), name("mail-device/" + device))) / 1000);
      } catch {
        metrics?.inc("rate_unavailable");
        check(false, "Временно недоступно. Повторите позже", 503);
      }
    },
    async rate(key, max, interval) {
      let count;
      try {
        count = await redis.eval(increment, 1, name(key), interval);
      } catch {
        metrics?.inc("rate_unavailable");
        check(false, "Временно недоступно. Повторите позже", 503);
      }
      check(Number(count) <= max, "Слишком много попыток. Попробуйте позже", 429);
    },
    forget: (key) => redis.del(name(key)),
  };
}
