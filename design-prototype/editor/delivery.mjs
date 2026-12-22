import { createHash } from "node:crypto";
import { createReadStream, readFileSync } from "node:fs";
import { pipeline } from "node:stream";
import { gameRewardPreviewMeta } from "./game-reward-values.mjs";
import { accountLinkPath } from "./account-contract.mjs";

const output = new URL("../dist/", import.meta.url);
export const withAdminPreview = (html) => html.replace("<head>", '<head><meta name="radio-admin-preview" content="1">' + gameRewardPreviewMeta());

function acceptsGzip(header = "") {
  const values = new Map(header.toLowerCase().split(",").map((item) => {
    const [encoding, quality] = item.trim().split(/\s*;\s*q\s*=\s*/);
    return [encoding, Number(quality ?? 1)];
  }));
  return (values.get("gzip") ?? values.get("*") ?? 0) > 0;
}

// A single byte range is enough for audio seeking. Ignore unknown units and multi-range requests.
function audioRange(header, size) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header);
  if (!match || (!match[1] && !match[2])) return null;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  return { start, end };
}

// Choose the login mode once per deployment. Never derive cached content from a viewer's cookie.
export function publicDelivery(emailLogin) {
  const { files, critical } = JSON.parse(readFileSync(new URL("manifest.json", output), "utf8"));
  const shell = emailLogin ? "email.html" : "index.html";
  const cache = new Map();
  for (const key of [shell, ...critical]) {
    cache.set(key, readFileSync(new URL(key, output)));
    if (files[key].gzip) cache.set(key + ".gz", readFileSync(new URL(key + ".gz", output)));
  }
  const revision = createHash("sha256").update(cache.get(shell)).digest("hex");

  function serve(req, res, path) {
    const linkPage = emailLogin && path === accountLinkPath;
    const home = path === "/" || linkPage;
    const key = home ? shell : path.slice(1);
    // Serve only the manifest's hashed resources. Never map arbitrary request paths onto disk.
    if (!home && (!path.startsWith("/assets/") || !Object.hasOwn(files, key))) {
      res.writeHead(404);
      return res.end();
    }
    const { type, size, gzip } = files[key];
    const compressed = gzip && acceptsGzip(req.headers["accept-encoding"]);
    const file = compressed ? key + ".gz" : key;
    const etag = '"' + (home ? revision : key.slice(7, 71)) + (compressed ? "-gz" : "") + '"';
    res.setHeader("Content-Type", type);
    res.setHeader("ETag", etag);
    if (gzip) res.setHeader("Vary", "Accept-Encoding");
    if (compressed) res.setHeader("Content-Encoding", "gzip");
    res.setHeader("Cache-Control", linkPage ? "no-store" : home
      ? "public, max-age=0, s-maxage=60, must-revalidate"
      : "public, max-age=31536000, immutable");
    const tags = req.headers["if-none-match"]?.split(",").map((v) => v.trim().replace(/^W\//, ""));
    if (tags?.includes(etag) || tags?.includes("*")) {
      res.writeHead(304);
      return res.end();
    }
    let range = null;
    if (type.startsWith("audio/")) {
      res.setHeader("Accept-Ranges", "bytes");
      if (!req.headers["if-range"] || req.headers["if-range"] === etag) {
        range = audioRange(req.headers.range, size);
      }
    }
    if (range && range.start > range.end) {
      res.writeHead(416, { "Content-Range": "bytes */" + size, "Cache-Control": "no-store" });
      return res.end();
    }
    if (range) res.setHeader("Content-Range", `bytes ${range.start}-${range.end}/${size}`);
    const length = range ? range.end - range.start + 1 : compressed ? gzip : size;
    res.writeHead(range ? 206 : 200, { "Content-Length": length });
    if (req.method === "HEAD") return res.end();
    if (cache.has(file) && !range) return res.end(cache.get(file));
    pipeline(createReadStream(new URL(file, output), range ?? {}), res, (error) => {
      if (error) res.destroy(error);
    });
  }
  return Object.assign(serve, { adminPreview: withAdminPreview(cache.get(shell).toString("utf8")) });
}
