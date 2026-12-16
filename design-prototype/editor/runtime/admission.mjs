import { check, digest } from "./common.mjs";

// Separate capacity for large bodies, analytics, login, snapshots and business writes.
// Shed excess work before opening a database transaction or buffering a request body.
export function admission(metrics) {
  const capacity = { uploads: 3, media: 12, events: 8, accounts: 40, commands: 96, editor: 8, reads: 160 };
  const counts = {};
  return (req) => {
    const path = req.url;
    const lane = /^\/(?:local|admin)\/media\//.test(path) ? "media"
      : path.startsWith("/admin/") ? "editor" : path === "/local/event" ? "events"
      : path.startsWith("/local/account-") ? "accounts" : path === "/local/state" ? "reads"
      : path === "/local/entry" && !(Number(req.headers["content-length"]) <= 80000) ? "uploads" : "commands";
    counts[lane] ??= 0;
    if (counts[lane] >= capacity[lane]) {
      metrics?.inc("rejected_" + lane);
      check(false, "Сервис занят. Повторите позже", 503);
    }
    counts[lane]++;
    return () => counts[lane]--;
  };
}

const increment = `
local hits = redis.call('INCR', KEYS[1])
if hits == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end
return hits`;

export function limiter(redis, metrics) {
  const name = (key) => "mts:rate:" + digest(key);
  return {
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
