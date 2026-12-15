const fs = require("fs"),
  path = require("path"),
  es = require("esbuild");
const { comdi } = require("./media-config.mjs");
const widget = fs.existsSync(".env.local")
  ? require("node:util").parseEnv(fs.readFileSync(".env.local", "utf8"))
  : {};
function embedId(name) {
  const value = process.env[name] ?? widget[name] ?? "";
  if (!/^[a-zA-Z0-9_-]{0,128}$/.test(value)) throw Error("Проверьте " + name);
  return value;
}
const watchOverride = embedId("COMDI_WATCH_KEY");
const widgetOverride = embedId("COMDI_WIDGET_KEY");
if (!!watchOverride !== !!widgetOverride) throw Error("Для COMDI нужны оба идентификатора");
const watchId = watchOverride || comdi.watchKey;
const widgetId = widgetOverride || comdi.widgetKey;
const studioPhone = process.env.STUDIO_PHONE || widget.STUDIO_PHONE || "8 800 200 08 30";
if (!/^[\d+() -]{5,32}$/.test(studioPhone)) throw Error("Проверьте STUDIO_PHONE");
const files = {};
for (const entry of fs.readdirSync("assets", { recursive: true })) {
  const key = entry.split(path.sep).join("/");
  const name = "assets/" + key;
  if (fs.statSync(name).isFile()) {
    const mime = {
      woff2: "font/woff2",
      webp: "image/webp",
      jpg: "image/jpeg",
      png: "image/png",
      mp3: "audio/mpeg",
      wav: "audio/wav",
      svg: "image/svg+xml",
    }[key.split(".").pop()];
    if (mime) files[key] = { mime, bytes: fs.readFileSync(name) };
  }
}
const cityLabel = (label) => label.replaceAll("ё", "е").replaceAll("Ё", "Е");
const cities = require("russia-cities-data/russia-cities.json")
  .sort((a, b) => b.population - a.population)
  .map((x) => [
    cityLabel(x.name),
    cityLabel(x.region?.fullname || x.name),
    cityLabel(x.region?.district || "Центральный"),
    x.coords.lat,
    x.coords.lon,
  ]);
const bundle = (supportModule = "") => es.buildSync({
  entryPoints: ["prototype.jsx"],
  bundle: true,
  format: "iife",
  jsx: "automatic",
  minify: true,
  write: false,
  legalComments: "inline",
  define: {
    "process.env.NODE_ENV": '"production"',
    "process.env.RADIO_SUPPORT_MODULE": JSON.stringify(supportModule),
    "process.env.COMDI_WATCH_KEY": JSON.stringify(watchId),
    "process.env.COMDI_WIDGET_KEY": JSON.stringify(widgetId),
    "process.env.STUDIO_PHONE": JSON.stringify(studioPhone),
  },
}).outputFiles[0].text;
const styles = (urls) => fs.readFileSync("theme.css", "utf8").replace(/url\(asset:([^)]+)\)/g, (_, key) => {
  if (!urls[key]) throw Error(key);
  return "url(" + urls[key] + ")";
});
const license = ["react", "react-dom", "lucide-react", "russia-cities-data"]
  .map((n) => n + "\n" + fs.readFileSync("node_modules/" + n + "/LICENSE", "utf8"))
  .join("\n");

module.exports = { files, cities, bundle, styles, license };
