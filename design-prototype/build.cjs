const fs = require("fs"),
  path = require("path"),
  es = require("esbuild");
const { radioStream, comdi } = require("./media-config.mjs");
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
for (const key of fs.readdirSync("assets", { recursive: true })) {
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
    if (mime) files[key] = "data:" + mime + ";base64," + fs.readFileSync(name).toString("base64");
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
const js = es.buildSync({
  entryPoints: ["prototype.jsx"],
  bundle: true,
  format: "iife",
  jsx: "automatic",
  minify: true,
  write: false,
  legalComments: "inline",
  define: {
    "process.env.NODE_ENV": '"production"',
    "process.env.COMDI_WATCH_KEY": JSON.stringify(watchId),
    "process.env.COMDI_WIDGET_KEY": JSON.stringify(widgetId),
    "process.env.STUDIO_PHONE": JSON.stringify(studioPhone),
  },
}).outputFiles[0].text;
const css = fs.readFileSync("theme.css", "utf8").replace(/url\(asset:([^)]+)\)/g, (_, n) => {
  if (!files[n]) throw Error(n);
  return "url(" + files[n] + ")";
});
const license = ["react", "react-dom", "lucide-react", "russia-cities-data"]
  .map((n) => n + "\n" + fs.readFileSync("node_modules/" + n + "/LICENSE", "utf8"))
  .join("\n");
const page =
  '<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="referrer" content="no-referrer"><meta name="robots" content="noindex"><meta name="theme-color" content="#c5bdf4"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data: blob:; media-src data: blob: ' +
  radioStream +
  '; connect-src data: blob:; style-src \'unsafe-inline\'; font-src data:; script-src \'unsafe-inline\' https://broadcast.comdi.com/widget/static/js/embed-player.js; frame-src \'self\' https://broadcast.comdi.com; form-action \'none\'"><title>Новогодняя распаковка — дизайн-прототип МТС</title><link rel="icon" href="' +
  files["img/kv/mts-logo.webp"] +
  '"><style>' +
  css +
  '</style></head><body><div id="root"></div><script>const ART=' +
  JSON.stringify(files) +
  ",CITIES=" +
  JSON.stringify(cities) +
  ";" +
  js.replaceAll("</script", "<\\/script") +
  "</script><!-- " +
  license +
  " --></body></html>";
fs.writeFileSync(process.argv[2] || "../RadioMTS-design.html", page);
console.log(files && Object.keys(files).length, "assets,", page.length, "bytes");
const preview = fs
  .readFileSync("review.html", "utf8")
  .replace(/url\(asset:([^)]+)\)/g, (_, n) => "url(" + files[n] + ")")
  .replace("MARK_MTS", files["img/kv/mts-logo.webp"])
  .replace("PREVIEW_CONTENT", () => page.replaceAll("&", "&amp;").replaceAll('"', "&quot;"));
fs.writeFileSync(
  process.argv[3] ||
    (process.argv[2] ? path.join(path.dirname(process.argv[2]), "review.html") : "../RadioMTS-review.html"),
  preview,
);
