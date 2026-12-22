import { earnedPhoneGroups, allPhoneGroupsEarned } from "./game-rewards.mjs";
import { gameRewardValues, rewardGroupsForWins } from "./editor/game-reward-values.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { radioStream, comdi } from "./media-config.mjs";
import { defaults, keepPrepositions } from "./editor/shared.mjs";
import { captions, days, forecastStations, predictions, questions, quizResults } from "./content.js";
import { cityPoint, mapRegionOf } from "./map-geography.mjs";
import {
  applyPortraitAlpha, clearPortraitBackdrop, portraitMatte, portraitSupport, reconcilePortraitBackdrop, protectLowerGarments,
} from "./card-matte.js";
import { placeCardPhoto, portraitBounds } from "./postcard.js";

function portraitSample(width, height, occupied) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (occupied(x, y)) data[(y * width + x) * 4 + 3] = 255;
    }
  }
  return { data, width, height };
}

test("Боковые срезы по краям свитера распознаются без увеличения портрета", () => {
  const bust = portraitSample(126, 160, (x, y) =>
    ((x - 65) / 23) ** 2 + ((y - 38) / 30) ** 2 < 1 ||
    (x >= 22 && x <= 108 && y >= 64 && y <= 146));
  const crop = portraitBounds(bust);
  assert.deepEqual(crop, { x: 22, y: 9, width: 87, height: 138,
    clippedLeft: true, clippedRight: true, clippedTop: false, clippedBottom: true });
  const frame = { x: 61.98, y: 211.025, size: 967.545 };
  const placement = placeCardPhoto(crop, true);
  assert.ok(placement.x > frame.x);
  assert.ok(placement.x + placement.width < frame.x + frame.size);
  assert.ok(Math.abs(placement.width / placement.height - crop.width / crop.height) < 0.001);
  assert.ok(Math.abs(placement.y - frame.y) < 0.001);
  assert.ok(Math.abs(placement.y + placement.height - frame.y - frame.size) < 0.001);
  const expanded = placeCardPhoto({ ...crop, width: 106, clippedLeft: false, clippedRight: false }, true);
  assert.equal(expanded.height, placement.height);
  assert.equal(expanded.y, placement.y);
});

test("Узкий портрет и кадр с целым низом остаются внутри рамки", () => {
  const frame = { x: 61.98, y: 211.025, size: 967.545 };
  for (const photo of [{ width: 38, height: 126, clippedBottom: true },
    { width: 87, height: 138, clippedBottom: false }]) {
    const placement = placeCardPhoto({ ...photo, clippedLeft: true, clippedRight: true }, true);
    assert.ok(placement.x > frame.x);
    assert.ok(placement.y >= frame.y - 0.001);
    assert.ok(placement.y + placement.height <= frame.y + frame.size + 0.001);
  }
  const singleCut = placeCardPhoto({ width: 87, height: 138, clippedRight: true }, true);
  assert.ok(singleCut.x > frame.x);
  assert.ok(Math.abs(singleCut.x + singleCut.width - frame.x - frame.size) < 0.001);
});

test("Группа с круглыми контурами сохраняет свободные поля в рамке", () => {
  const group = portraitSample(120, 88, (x, y) =>
    [35, 85].some(center => ((x - center) / 19) ** 2 + ((y - 44) / 37) ** 2 < 1));
  const crop = portraitBounds(group);
  assert.equal(crop.clippedLeft || crop.clippedRight || crop.clippedTop || crop.clippedBottom, false);
  assert.equal(placeCardPhoto(crop, true).wide, true);
});

test("Автокадрирование центрирует портрет целиком при том же масштабе", () => {
  const frame = { x: 61.98, y: 211.025, size: 967.545 };
  for (const [crop, cutout] of [
    [{ width: 70, height: 100 }, true],
    [{ width: 100, height: 70 }, true],
    [{ width: 70, height: 100, clippedLeft: true }, true],
    [{ width: 120, height: 80 }, false],
  ]) {
    const previous = placeCardPhoto(crop, cutout);
    const centered = placeCardPhoto(crop, cutout, true);
    assert.deepEqual([centered.width, centered.height, centered.wide], [previous.width, previous.height, previous.wide]);
    assert.ok(Math.abs(centered.x + centered.width / 2 - frame.x - frame.size / 2) < 0.001);
    assert.ok(Math.abs(centered.y + centered.height / 2 - frame.y - frame.size / 2) < 0.001);
  }
});

test("Маска свитера защищает нижнюю одежду двух людей на разных уровнях", () => {
  const width = 8, height = 8;
  const clothes = new Uint8ClampedArray(width * height), protectedAreas = new Float32Array(clothes.length);
  const poses = [0.50, 0.75].map((hip, person) => {
    const points = Array.from({ length: 33 }, () => ({ x: 0.25 + person * 0.5, y: 0.15 }));
    points[23].y = points[24].y = hip;
    for (const i of [25, 26, 27, 28]) points[i].y = 0.98;
    return points;
  });
  protectLowerGarments({ clothes, protectedAreas, width, height }, poses);
  assert.equal(clothes[2 * width + 1], 0);
  assert.equal(clothes[5 * width + 1], 255);
  assert.equal(clothes[5 * width + 5], 0);
  assert.equal(clothes[7 * width + 5], 255);
  assert.equal(protectedAreas[7 * width + 5], 1);
});

test("Маска свитера учитывает наклон тела на несоразмерной маске", () => {
  const width = 20, height = 20;
  const clothes = new Uint8ClampedArray(width * height), protectedAreas = new Float32Array(clothes.length);
  const points = Array.from({ length: 33 }, () => ({ x: 0, y: 0, visibility: 0 }));
  for (const [i, x, y] of [[11,.22,.29], [12,.28,.21], [13,.32,.41], [15,.36,.55],
    [23,.63,.54], [24,.67,.46], [25,.82,.59], [26,.83,.49], [27,.95,.64], [28,.95,.57]]) {
    points[i] = { x, y, visibility: 1 };
  }
  protectLowerGarments({ clothes, protectedAreas, width, height }, [points], 1.5);
  assert.equal(clothes[10 * width + 6], 0);
  assert.equal(clothes[9 * width + 15], 255);
  assert.equal(protectedAreas[9 * width + 15], 1);
});

test("Маска открытки сохраняет две фигуры и убирает маленький фрагмент фона", () => {
  const width = 24, height = 16, foreground = new Float32Array(width * height);
  const apparel = new Float32Array(foreground.length);
  for (const left of [2, 15]) {
    for (let y = 4; y < 12; y++) {
      for (let x = left; x < left + 6; x++) {
        foreground[y * width + x] = y === 4 ? 0.65 : 0.92;
        if (y > 8) apparel[y * width + x] = 0.95;
      }
    }
  }
  const fragment = 4 * width + 11;
  foreground[fragment] = foreground[fragment + 1] = 0.98;
  foreground[3 * width + 4] = 0.45;
  apparel[3 * width + 4] = 0.44;
  const scores = { foreground, apparel, width, height };
  const support = portraitSupport(scores);
  assert.deepEqual(support.bounds, { left: 2, top: 4, right: 20, bottom: 11 });
  const { person, clothes } = portraitMatte(scores, support);
  assert.equal(person[fragment], 0);
  assert.equal(person[6 * width + 4], 255);
  assert.equal(person[6 * width + 17], 255);
  assert.ok(person[3 * width + 4] > 0 && person[3 * width + 4] < 255);
  assert.equal(clothes[6 * width + 4], 255);
  assert.equal(clothes[10 * width + 4], 0);
  assert.equal(clothes[3 * width + 4], 0);
});

test("Маска одежды сохраняет явно распознанные лицо, волосы и аксессуары даже при пересечении с одеждой", () => {
  const width = 8, height = 8;
  const foreground = new Float32Array(width * height).fill(1);
  const apparel = new Float32Array(width * height).fill(0.9);
  const protectedAreas = new Float32Array(width * height);
  protectedAreas[3 * width + 3] = 0.8;
  const scores = { foreground, apparel, protectedAreas, width, height };
  const { person, clothes } = portraitMatte(scores, portraitSupport(scores));
  assert.equal(clothes[3 * width + 3], 255);
  assert.equal(clothes[3 * width + 4], 0);
  assert.equal(person[3 * width + 3], 255);
});

test("Контур убирает полосу стены и сохраняет контрастную деталь рядом", () => {
  const person = Uint8ClampedArray.of(0, 255, 255, 255, 255);
  const clothes = Uint8ClampedArray.of(255, 0, 0, 255, 0);
  const foreground = Float32Array.of(0.06, 0.85, 0.9, 0.92, 0.98);
  const data = Uint8ClampedArray.from([
    167, 162, 158, 255, 164, 159, 155, 255, 158, 154, 150, 255,
    37, 45, 59, 255, 156, 151, 147, 255,
  ]);
  clearPortraitBackdrop({ person, clothes, foreground }, { width: 5, height: 1, data });
  assert.deepEqual([...person], [0, 0, 0, 255, 255]);
  assert.deepEqual([...clothes], [255, 255, 255, 255, 0]);
});

test("Уточнение группового фото очищает проход к фону и сохраняет закрытый предмет", () => {
  const width = 8, foreground = new Float32Array(width * 5).fill(0.94);
  foreground[0] = 0.05;
  const proposed = new Float32Array(foreground);
  proposed[1] = proposed[2] = proposed[width + 2] = 0.15;
  const laptop = 2 * width + 5;
  proposed[laptop] = 0.15;
  reconcilePortraitBackdrop(foreground, proposed, width);
  assert.equal(foreground[width + 2], proposed[width + 2]);
  assert.ok(foreground[laptop] > 0.9);
});

test("Цвет исходного фото уточняет границу маски и сохраняет пиксели портрета", () => {
  const pixels = Uint8ClampedArray.from([240, 240, 240, 255, 240, 240, 240, 255, 35, 18, 12, 255, 35, 18, 12, 190]);
  const colors = Uint8ClampedArray.from([240, 240, 240, 255, 35, 18, 12, 255]);
  applyPortraitAlpha({ data: pixels, width: 4, height: 1 }, { data: colors, width: 2, height: 1 }, Uint8Array.of(0, 255));
  assert.ok(pixels[7] < 15);
  assert.ok(pixels[11] > 240);
  assert.deepEqual([...pixels.slice(12)], [35, 18, 12, 190]);
});

test("Метки городов попадают в контуры восьми зон музыкальной карты", () => {
  const svg = readFileSync(new URL("./assets/img/map/russia.svg", import.meta.url), "utf8");
  const ringsByZone = new Map(
    Array.from(svg.matchAll(/<path id="zone-(\d+)" d="([^"]+)"/g), ([, id, path]) => [
      Number(id),
      Array.from(path.matchAll(/M([^Z]+)Z/g), ([, ring]) =>
        ring.split(" ").map((pair) => pair.split(",").map(Number)),
      ),
    ]),
  );
  assert.equal(ringsByZone.size, 8);
  assert.doesNotMatch(svg, /id="claimed-territories"/);
  const cities = JSON.parse(readFileSync(new URL(import.meta.resolve("russia-cities-data/russia-cities.json")), "utf8"));
  let excluded = 0;
  for (const { name, region, coords } of cities) {
    const city = [name, region.fullname, region.district, coords.lat, coords.lon];
    const zone = mapRegionOf(city);
    if (zone === null) {
      excluded += 1;
      continue;
    }
    const [x, y] = cityPoint(city);
    const rings = ringsByZone.get(zone);
    assert.ok(rings, city.slice(0, 3).join(", "));
    let inside = false;
    for (const ring of rings) {
      let [previousX, previousY] = ring.at(-1);
      for (const [nextX, nextY] of ring) {
        if (
          (previousY > y) !== (nextY > y) &&
          x < previousX + (nextX - previousX) * (y - previousY) / (nextY - previousY)
        ) inside = !inside;
        [previousX, previousY] = [nextX, nextY];
      }
    }
    assert.ok(inside, city.slice(0, 3).join(", "));
  }
  assert.equal(excluded, 129);
  assert.equal(cities.length - excluded, 1102);
});

test("Тексты первого окошка сохраняют ё и неразрывные пробелы", () => {
  const copy = [
    ...days[1],
    ...questions.flat(),
    ...quizResults.flatMap(({ name, description, superpower, wish }) => [name, description, superpower, wish]),
  ];
  const breakAfterShortWord =
    /(?<![\p{L}-])(?:а|в|во|для|до|за|и|из|к|на|не|но|о|об|обо|от|по|под|при|с|со|среди|у|благодаря)[ \t]/iu;
  for (const text of copy) {
    assert.doesNotMatch(text, breakAfterShortWord, text);
  }
  assert.ok(questions.flat().includes("Всё планирую заранее"));
  assert.match(quizResults[0].description, /ёлка наряжена/u);
});

test("Подписи календаря, открыток и предсказаний не разрываются после предлогов", () => {
  const copy = [...days.slice(1).flat(), ...captions, ...predictions, ...forecastStations.map(({ name }) => name)];
  for (const text of copy) assert.equal(keepPrepositions(text), text);
  assert.equal(keepPrepositions("В эфире · из-за погоды"), "В\u00a0эфире · из-за\u00a0погоды");
});

test("У BRAIN пять частот и общий набор из 45 предсказаний без нумерации и точек", () => {
  assert.equal(forecastStations.map(({ letter }) => letter).join(""), "BRAIN");
  assert.deepEqual(forecastStations.map(({ frequency }) => frequency), [88.1, 92.4, 96.7, 101.2, 105.8]);
  assert.equal(predictions.length, 45);
  assert.equal(new Set(predictions).size, 45);
  for (const text of predictions) {
    assert.doesNotMatch(text, /\d|\.$/u, text);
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
  assert.ok(JSON.parse(cityData).some(([name]) => name === "Орёл"));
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

test("Цифры открываются только за сохранённые победы и сохраняют порядок окошек", () => {
  const testValues = gameRewardValues("12,34,56,78,90");
  assert.deepEqual(gameRewardValues(""), {});
  assert.throws(() => gameRewardValues("12,34,56"), /пять пар цифр/);
  assert.deepEqual(earnedPhoneGroups({ confettiWon: true, phoneGroups: { confettiWon: "34" } }), ["••", "34", "••", "••", "••"]);
  assert.deepEqual(earnedPhoneGroups({ starsWon: true, confettiWon: true, phoneGroups: { starsWon: "12", confettiWon: "34" } }), ["12", "34", "••", "••", "••"]);
  assert.deepEqual(earnedPhoneGroups({ pairsWon: true, phoneGroups: { pairsWon: "90" } }), ["••", "••", "••", "••", "90"]);
  assert.deepEqual(earnedPhoneGroups({ confettiWon: true, phoneGroups: testValues }), ["••", "34", "••", "••", "••"]);
  const completed = { starsWon: true, confettiWon: true, warmWon: true, globeWon: true, pairsWon: true, phoneGroups: testValues };
  assert.deepEqual(earnedPhoneGroups(completed), ["12", "34", "56", "78", "90"]);
  assert.equal(allPhoneGroupsEarned(completed), true);
  assert.equal(allPhoneGroupsEarned({ ...completed, starsWon: false }), false);
  assert.deepEqual(rewardGroupsForWins(new Set(["confettiWin"]), testValues), { confettiWon: "34" });
});
