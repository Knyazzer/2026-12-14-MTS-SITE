// Produce an offline package for a static origin. Only the public/ subfolder is web content.
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";

const dist = fileURLToPath(new URL("./dist/", import.meta.url));
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");

export function exportCdn(mode, destination) {
  if (!["preview", "email"].includes(mode)) throw Error("Выберите режим preview или email");
  const shell = mode === "email" ? "email.html" : "index.html";
  const { files, critical } = JSON.parse(readFileSync(join(dist, "manifest.json"), "utf8"));
  const html = readFileSync(join(dist, shell));
  mkdirSync(destination, { recursive: true });
  const folder = mkdtempSync(join(destination, mode + "-" + sha(html) + "-"));
  const web = join(folder, "public");
  mkdirSync(join(web, "assets"), { recursive: true });
  for (const [file, info] of Object.entries(files)) {
    if (file !== shell && !file.startsWith("assets/")) continue;
    const bytes = readFileSync(join(dist, file));
    if (file !== shell && !file.startsWith("assets/" + sha(bytes) + ".")) throw Error(file);
    const target = join(web, file === shell ? "index.html" : file);
    writeFileSync(target, bytes);
    if (info.gzip) {
      const gzip = readFileSync(join(dist, file + ".gz"));
      if (!bytes.equals(gunzipSync(gzip))) throw Error(file + ".gz");
      writeFileSync(target + ".gz", gzip);
    }
  }
  writeFileSync(join(folder, "prewarm.txt"), ["/", ...critical.map((file) => "/" + file)].join("\n") + "\n");
  return folder;
}

if (resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(exportCdn(process.argv[2], join(dist, "cdn")));
}
