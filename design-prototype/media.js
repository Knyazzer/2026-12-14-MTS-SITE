import { quizResults, backgrounds, captions, bands, fm } from "./content";
let current;
export function stopSound() {
  const old = current;
  current = null;
  if (old) {
    old.onended = null;
    old.pause();
    old.removeAttribute("src");
    old.load();
  }
}
export async function sound(url, loop = false, ended = () => {}) {
  stopSound();
  const audio = new Audio(url);
  current = audio;
  audio.volume = 0.65;
  audio.loop = loop;
  audio.onended = () => {
    if (current === audio) {
      current = null;
      ended();
    }
  };
  try {
    await audio.play();
  } catch (error) {
    if (current !== audio) return;
    current = null;
    throw error;
  }
}
export function save(url, name) {
  let link = document.createElement("a");
  link.download = name;
  link.href = url;
  link.click();
}
export async function share(url, name, notify) {
  try {
    const b = await fetch(url).then((r) => r.blob()),
      file = new File([b], name, { type: b.type });
    if (navigator.canShare?.({ files: [file] })) {
      await navigator.share({ files: [file], title: "Новогодняя распаковка" });
      return;
    }
  } catch (e) {
    if (e.name === "AbortError") return;
  }
  save(url, name);
  notify("Файл можно переслать коллегам после скачивания");
}
export const profileArt = [100, 402, 998, 695];
async function image(src) {
  const im = new Image();
  im.src = src;
  await im.decode();
  return im;
}
export async function picture(day, o) {
  const result = day === 1 ? quizResults[o.i] : null;
  const extendedResult = Boolean(result?.superpower || result?.wish);
  const w = day === 6 ? 900 : 1080,
    h = day === 6 ? 1200 : extendedResult ? 1700 : 1350,
    c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const g = c.getContext("2d");
  await document.fonts.ready;
  g.drawImage(await image(ART["img/p13/" + backgrounds[o.bg || 0] + ".webp"]), 0, 0, w, h);
  g.textBaseline = "top";
  function wrap(t, x, y, width, size, color = "#fff", wide = true) {
    g.fillStyle = color;
    g.font = "500 " + size + "px " + (wide ? "Wide" : "Text");
    let line = "";
    for (let s of t.split(" ")) {
      if (line && g.measureText(line + " " + s).width > width) {
        g.fillText(line, x, y);
        line = "";
        y += size * 1.14;
      }
      line += (line ? " " : "") + s;
    }
    g.fillText(line, x, y);
    return y + size * 1.14;
  }
  wrap("НОВОГОДНЯЯ РАСПАКОВКА", 48, 38, 435, 35);
  g.drawImage(await image(ART["img/kv/mts-logo.webp"]), w - 128, 38, 80, 80);
  if (day === 6) {
    const photo = await image(o.photo),
      ratio = Math.min(788 / photo.width, 776 / photo.height),
      pw = photo.width * ratio,
      ph = photo.height * ratio;
    g.save();
    g.fillStyle = "rgba(255,255,255,.25)";
    g.fillRect(44, 170, 812, 812);
    g.strokeStyle = "#fff";
    g.lineWidth = 5;
    g.strokeRect(44, 170, 812, 812);
    g.drawImage(photo, (900 - pw) / 2, 576 - ph / 2, pw, ph);
    g.restore();
    g.shadowColor = "#443e95";
    g.shadowBlur = 14;
    wrap(captions[o.tx].toUpperCase(), 44, 1010, 812, 48);
  } else {
    if (result?.image) {
      g.drawImage(await image(ART[result.image]), 240, 160, 600, 802);
    } else if (result) {
      g.drawImage(await image(ART["characters.jpg"]), profileArt[o.i], 169, 270, 361, 240, 160, 600, 802);
    } else {
      g.fillStyle = "#283fcf";
      g.beginPath();
      g.roundRect(65, 298, 950, 470, 40);
      g.fill();
      wrap(fm[o.i] + " FM", 115, 410, 850, 102);
      wrap("НА ЧАСТОТЕ BRAIN", 115, 578, 850, 46);
    }
    g.fillStyle = "#fff";
    g.beginPath();
    g.roundRect(48, 924, 984, h - 980, 38);
    g.fill();
    const y = wrap((result?.name ?? bands[o.i]).toUpperCase(), 94, 976, 900, 49, "#212347");
    let bottom = wrap(result?.description ?? o.text, 94, y + 24, 880, 34, "#1d2023", false);
    if (result?.superpower) {
      bottom = wrap("Твоя суперсила: " + result.superpower, 94, bottom + 20, 880, 32, "#1d2023", false);
    }
    if (result?.wish) {
      wrap("Пожелание на\u00a02027 год: " + result.wish, 94, bottom + 20, 880, 32, "#1d2023", false);
    }
  }
  return c.toDataURL(day === 6 ? "image/jpeg" : "image/png", 0.93);
}
