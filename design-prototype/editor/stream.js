// Retry a lost HTTP acknowledgement with exactly the same id and body.
export async function command(url, data, signal) {
  const reliable = /\/(entry|story-like|event|account-code|message|edit|settings|answer-key|answer-draw)$/.test(url);
  const headers = { "Content-Type": "application/json" };
  if (reliable) headers["Idempotency-Key"] = crypto.randomUUID();
  const options = { method: "POST", headers, body: JSON.stringify(data) };
  const send = () => fetch(url, { ...options, signal: signal ?? AbortSignal.timeout(15000) });
  try {
    return await send();
  } catch (error) {
    if (!reliable || signal?.aborted) throw error;
    return send();
  }
}

// Each connection starts from the same transactional snapshot as its cursor.
export function watch(path, load, apply, onError) {
  let socket, timer, deadline, stream, failures = 0, closed = false, loading;
  const clear = () => {
    clearTimeout(deadline);
    clearTimeout(timer);
    const old = socket;
    socket = null;
    old?.close();
  };
  function retry(snapshot) {
    if (closed) return;
    clear();
    const delay = Math.min(30000, 500 * 2 ** Math.min(failures++, 6));
    timer = setTimeout(snapshot || failures >= 4 ? refresh : connect, delay * (0.5 + Math.random()));
  }
  function connect() {
    if (closed) return;
    clear();
    if (!stream) return retry(true);
    const url = new URL(path, location.href);
    url.protocol = location.protocol === "https:" ? "wss:" : "ws:";
    url.search = new URLSearchParams(stream);
    let ws;
    try {
      ws = socket = new WebSocket(url);
    } catch { return retry(true); }
    deadline = setTimeout(() => retry(false), 12000);
    ws.onclose = () => {
      if (socket === ws) retry(false);
    };
    ws.onmessage = ({ data }) => {
      if (socket !== ws) return;
      clearTimeout(deadline);
      try {
        const batch = JSON.parse(data);
        if (batch.type !== "batch") return retry(true);
        failures = 0;
        if (batch.cursor < stream.cursor) return;
        if (batch.events.length && apply(batch.events)) {
          clear();
          timer = setTimeout(refresh, 150 + Math.random() * 350);
          return;
        }
        stream.cursor = batch.cursor;
      } catch { retry(true); }
    };
  }
  async function refresh() {
    if (closed) return;
    if (loading) return loading;
    clear();
    loading = load().then((next) => {
      stream = next;
      if (!closed) connect();
    }).catch((error) => {
      if (!closed) { onError(error); retry(true); }
    }).finally(() => { loading = null; });
    return loading;
  }
  const resume = () => { if (!socket || socket.readyState > 1) refresh(); };
  window.addEventListener("online", resume);
  window.addEventListener("pageshow", resume);
  refresh();
  return {
    refresh,
    close() {
      closed = true;
      clear();
      window.removeEventListener("online", resume);
      window.removeEventListener("pageshow", resume);
    },
  };
}

export function updateSnapshot(snapshot, events) {
  for (const event of events) {
    if (event.type === "mine") return true;
    if (event.type === "config") snapshot.config = event.config;
    if (event.type === "blocked") snapshot.blocked = event.blocked;
    if (event.type === "phase") snapshot.phase = event.phase;
    if (event.type === "chat" || event.type === "hideChat") {
      snapshot.chat = snapshot.chat.filter((item) => item.id !== event.id);
      if (event.type === "chat") {
        snapshot.chat.push({ ...event, status: "approved" });
        snapshot.chat.sort((a, b) => a.id - b.id);
        snapshot.chat = snapshot.chat.slice(-100);
      }
    }
    if (["story", "hideStory", "likes"].includes(event.type)) {
      const row = snapshot.stories.find((r) => r[3] === event.id);
      snapshot.stories = snapshot.stories.filter((r) => r !== row);
      if (event.type === "story") snapshot.stories.push([
        event.byline, event.text, event.count, event.id, event.category, row?.[5] ?? false,
      ]);
      if (event.type === "likes" && row) snapshot.stories.push([
        row[0], row[1], event.count, row[3], row[4], event.liked ?? row[5],
      ]);
      snapshot.stories.sort((a, b) => b[2] - a[2] || b[3] - a[3]);
    }
  }
  return false;
}
