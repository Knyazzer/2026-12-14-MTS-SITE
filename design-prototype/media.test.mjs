import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { radioStream, comdi } from "./media-config.mjs";
import { defaults } from "./editor/shared.mjs";
import { days, forecastStations, predictions, questions, quizResults } from "./content.js";

test("Тексты первого окошка набраны без буквы ё и висящих предлогов", () => {
  const copy = [
    ...days[1],
    ...questions.flat(),
    ...quizResults.flatMap(({ name, description, superpower, wish }) => [name, description, superpower, wish]),
  ];
  const breakAfterShortWord =
    /(?<![\p{L}-])(?:а|в|во|для|до|за|и|из|к|на|не|но|о|об|обо|от|по|под|при|с|со|среди|у|благодаря)[ \t]/iu;
  for (const text of copy) {
    assert.doesNotMatch(text.normalize("NFC"), /[\u0401\u0451]/u, text);
    assert.doesNotMatch(text, breakAfterShortWord, text);
  }
});

test("У BRAIN пять частот и общий набор из 45 предсказаний без нумерации и точек", () => {
  assert.equal(forecastStations.map(({ letter }) => letter).join(""), "BRAIN");
  assert.deepEqual(forecastStations.map(({ frequency }) => frequency), [88.1, 92.4, 96.7, 101.2, 105.8]);
  assert.equal(predictions.length, 45);
  assert.equal(new Set(predictions).size, 45);
  for (const text of predictions) {
    assert.doesNotMatch(text, /[\dёЁ]|\.$/u, text);
  }
});

test("Оба макета содержат эфир и все 50 записей без локальных настроек", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "radio-media-"));
  t.after(() => rmSync(dir, { recursive: true }));
  const files = [join(dir, "site.html"), join(dir, "review.html")];
  execFileSync(process.execPath, ["build.cjs", ...files], {
    cwd: import.meta.dirname,
    env: { ...process.env, COMDI_WATCH_KEY: "", COMDI_WIDGET_KEY: "", STUDIO_PHONE: "" },
  });
  const [site, review] = files.map((name) => readFileSync(name, "utf8"));
  assert.ok(review.includes(site.replaceAll("&", "&amp;").replaceAll('"', "&quot;")));
  const cityData = site.split(",CITIES=")[1].split(";")[0];
  assert.doesNotMatch(cityData, /[\u0401\u0451]/u);
  assert.ok(JSON.parse(cityData).some(([name]) => name === "Орел"));
  assert.equal(defaults.stream, radioStream);
  assert.ok(site.includes("media-src data: blob: " + radioStream));
  assert.ok(site.includes("https://broadcast.comdi.com/widget/static/js/embed-player.js"));
  for (const [name, id] of Object.entries(comdi)) {
    assert.match(id, /^[a-zA-Z0-9_-]+$/);
    assert.ok(site.includes("data-" + name) && site.includes(id), name);
  }
  const embedded = JSON.parse(site.split("const ART=")[1].split(",CITIES=")[0]);
  assert.equal(new Set(quizResults.map(({ image }) => image)).size, 4);
  for (const { image } of quizResults) {
    assert.match(embedded[image], /^data:image\/jpeg;base64,/, image);
  }
  const names = (prefix, n, start = 1) =>
    Array.from({ length: n }, (_, i) => prefix + (i + start) + ".mp3");
  const expected = [
    ...names("snd/m", 9),
    ...names("snd/e", 7),
    ...names("snd/v", 8),
    ...names("map-demo/base", 8, 0),
    ...names("map-demo/mix", 8, 0),
    ...[4, 6, 8, 9, 10, 11, 13, 14, 15].map((n) => "map-demo/fx" + n + ".mp3"),
    "final-demo.wav",
  ];
  for (const name of expected) {
    const source = readFileSync(new URL("./assets/" + name, import.meta.url));
    const format = name.endsWith(".wav") ? "wav" : "mpeg";
    assert.ok(
      source.length > 44 && embedded[name] === "data:audio/" + format + ";base64," + source.toString("base64"),
      name,
    );
  }
});
