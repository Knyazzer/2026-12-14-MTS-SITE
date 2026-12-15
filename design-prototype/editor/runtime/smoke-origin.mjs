// Read-only pre-cutover check. Use only a fresh guest cookie and direct IPv4 connections.
import { createHash } from "node:crypto";
import { get } from "node:https";
import { isIPv4 } from "node:net";
import { checkServerIdentity } from "node:tls";
import WebSocket from "ws";

const { MTS_PROBE_ORIGIN: origin, MTS_PROBE_IP: ip, MTS_PROBE_ACCOUNTS: accounts } = process.env;
let stage = "configuration";
function check(ok, reason) {
  if (!ok) throw Object.assign(new Error(), { probeError: reason });
}

async function probe() {
  check(["https://radiomts.ru", "https://mts.knzteam.ru"].includes(origin), "origin");
  check(isIPv4(ip), "IPv4");
  check(["email", "preview"].includes(accounts), "accounts");
  check(process.env.NODE_TLS_REJECT_UNAUTHORIZED !== "0", "insecure TLS environment");
  check(!process.env.NODE_DEBUG, "debug logging enabled");
  const host = new URL(origin).hostname;
  // Dial the literal IP, while keeping both SNI and certificate verification on the site name.
  const tls = {
    family: 4, agent: false, servername: host, rejectUnauthorized: true,
    checkServerIdentity: (_, cert) => checkServerIdentity(host, cert),
    lookup() { throw new Error("DNS disabled"); },
  };
  function peer(response, status) {
    check(response.socket?.authorized && response.socket.remoteAddress === ip, "TLS or peer mismatch");
    check(response.statusCode === status, "HTTP " + response.statusCode);
  }
  async function read(path, html = false) {
    stage = path;
    const response = await new Promise((resolve, reject) => {
      get({ ...tls, hostname: ip, path, signal: AbortSignal.timeout(10000),
        headers: { Host: host, "Accept-Encoding": "identity" } }, resolve).on("error", reject);
    });
    try {
      peer(response, 200);
      const headers = response.headers;
      const mime = headers["content-type"]?.split(";")[0];
      check(mime === (html ? "text/html" : "application/json"), "content type");
      if (!html) check(/\bno-store\b/i.test(headers["cache-control"] ?? ""), "private cache");
      if (path !== "/local/state") check(!headers["set-cookie"], "unexpected cookie");
      const chunks = [];
      let size = 0;
      for await (const chunk of response) {
        size += chunk.length;
        check(size <= (html ? 128 * 1024 : 8 * 1024 * 1024), "response too large");
        chunks.push(chunk);
      }
      const text = Buffer.concat(chunks).toString("utf8");
      return { data: html ? text : JSON.parse(text), cookies: headers["set-cookie"] ?? [] };
    } finally {
      response.destroy();
    }
  }

  const { data: shell } = await read("/", true);
  check(shell.includes('<meta name="radio-local" content="public-preview">') &&
    /<script defer src="\/assets\/[a-f0-9]{64}\.js">/.test(shell), "public shell");
  check(accounts === "email" ? shell.includes('<meta name="radio-accounts" content="email">')
    : !shell.includes('name="radio-accounts"'), "account mode");
  check((await read("/healthz")).data?.ok === true, "readiness");
  check((await read("/admin/api/session")).data?.login === null, "anonymous admin session");
  const { data, cookies } = await read("/local/state");
  check(data?.member === null && Array.isArray(data.mine) && !data.mine.length &&
    Array.isArray(data.chat) && (accounts === "preview" || !data.chat.length), "guest state");
  const value = cookies[0] ?? "";
  const visitor = /^radioVisitor=([a-f0-9]{64});/.exec(value)?.[1];
  const attrs = value.toLowerCase().split(/;\s*/);
  check(cookies.length === 1 && visitor && ["path=/local", "secure", "httponly", "samesite=strict"]
    .every(attr => attrs.includes(attr)) && !attrs.some(attr => attr.startsWith("domain=")), "guest cookie");
  const { binding, cursor } = data.stream ?? {};
  check(binding === createHash("sha256").update("stream/" + visitor + "/").digest("hex") &&
    Number.isSafeInteger(cursor) && cursor >= 0, "guest cursor or binding");

  async function subscribe(from) {
    const query = new URLSearchParams({ cursor: String(from), binding });
    const ws = new WebSocket("wss://" + ip + "/local/ws?" + query, {
      ...tls, origin, headers: { Host: host, Cookie: "radioVisitor=" + visitor },
      handshakeTimeout: 8000, followRedirects: false, perMessageDeflate: false, maxPayload: 256 * 1024,
    });
    let timer;
    try {
      return await new Promise((resolve, reject) => {
        let trusted = false;
        timer = setTimeout(() => reject(new Error("timeout")), 12000);
        ws.on("error", reject);
        ws.once("close", () => reject(new Error("early close")));
        ws.once("upgrade", response => {
          try {
            peer(response, 101);
            trusted = true;
          } catch (error) { reject(error); }
        });
        ws.once("message", (frame, binary) => {
          try {
            check(trusted && ws.readyState === WebSocket.OPEN && !binary, "WSS transport");
            const batch = JSON.parse(frame.toString());
            check(batch.type === "batch" && Array.isArray(batch.events) &&
              Number.isSafeInteger(batch.cursor) && batch.cursor >= from, "WSS batch");
            resolve(batch.cursor);
          } catch (error) { reject(error); }
        });
      });
    } finally {
      clearTimeout(timer);
      ws.terminate();
    }
  }
  stage = "WSS first batch";
  const next = await subscribe(cursor);
  stage = "WSS resume";
  await subscribe(next);
  console.log("OK HTTPS/SNI, peer, " + accounts + " shell, health, guest sessions, WSS first batch and resume");
}

try {
  await probe();
} catch (error) {
  // Library errors can carry URLs, response content and headers. Never print them.
  const code = error?.code;
  const detail = error?.probeError || (typeof code === "string" && /^[A-Z0-9_]{2,64}$/.test(code)
    ? code : "transport or response");
  console.error("FAIL " + stage + " (" + detail + ")");
  process.exitCode = 1;
}
