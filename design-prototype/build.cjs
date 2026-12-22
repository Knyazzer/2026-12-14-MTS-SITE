const fs = require("node:fs");
const path = require("node:path");
const { gameRewardPreviewMeta } = require("./editor/game-reward-values.mjs");
const { radioStream } = require("./media-config.mjs");
const { files: sources, cities, bundle, styles, gameStyles, license } = require("./build-common.cjs");

const files = {};
for (const [key, { mime, bytes }] of Object.entries(sources)) {
  files[key] = "data:" + mime + ";base64," + bytes.toString("base64");
}
const js = bundle();
const css = styles(files) + "\n" + gameStyles(files);
const page =
  '<!doctype html><html lang="ru"><head>' + gameRewardPreviewMeta() + '<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="referrer" content="no-referrer"><meta name="robots" content="noindex"><meta name="theme-color" content="#c5bdf4"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data: blob:; media-src data: blob: ' +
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
