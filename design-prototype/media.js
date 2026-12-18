import { quizNoteTitles, quizResults, backgrounds, captions, forecastStations } from "./content";
import { save } from "./download";
import { startInteraction } from "./telemetry";
export { save };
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
  const trace = startInteraction("audio_play");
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
    trace.finish(current === audio ? "ok" : "cancelled");
  } catch (error) {
    trace.finish(current === audio ? "failed" : "cancelled");
    if (current !== audio) return;
    current = null;
    throw error;
  }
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
  notify("Файл можно переслать коллегам после\u00a0скачивания");
}
async function image(src) {
  const im = new Image();
  im.src = src;
  await im.decode();
  return im;
}
async function quizPostcard(result) {
  const campaign = "НОВОГОДНЯЯ РАСПАКОВКА";
  const eyebrow = "Твой новогодний персонаж";
  const campaignFont = "500 36px Wide";
  const titleFont = "500 48px Wide";
  const bodyFont = '400 28px "MTS Compact"';
  const labelFont = '500 28px "MTS Compact"';
  const bodyLineHeight = 40;
  const [portrait, logo] = await Promise.all([
    image(ART[result.image]),
    image(ART["img/kv/mts-logo.webp"]),
    document.fonts.load(titleFont, `${campaign} ${result.name}`),
    document.fonts.load(bodyFont, [eyebrow, result.description, result.superpower, result.wish].join(" ")),
    document.fonts.load(labelFont, quizNoteTitles.join(" ")),
  ]);
  const width = 1080;
  const resolutionScale = 1.4;
  const canvas = document.createElement("canvas");
  canvas.width = width * resolutionScale;
  const g = canvas.getContext("2d");
  const ink = "#1d2023", secondary = "#626c77";
  const panelX = 48, panelY = 154, panelWidth = 984, padding = 36;
  const left = panelX + padding, top = panelY + padding, contentWidth = panelWidth - 2 * padding;
  const portraitWidth = 360;
  const portraitHeight = Math.round(portraitWidth * portrait.naturalHeight / portrait.naturalWidth);
  const textWidth = contentWidth - portraitWidth - padding;
  const textX = left + portraitWidth + padding;

  function linesFor(text, width, font) {
    g.font = font;
    const lines = [];
    let line = "";
    for (const word of text.split(" ")) {
      const next = line ? line + " " + word : word;
      if (line && g.measureText(next).width > width) {
        lines.push(line);
        line = word;
      } else {
        line = next;
      }
    }
    lines.push(line);
    return lines;
  }

  function drawLines(lines, x, y, lineHeight, font, color = ink) {
    g.font = font;
    g.fillStyle = color;
    lines.forEach((line, index) => g.fillText(line, x, y + index * lineHeight));
  }

  function roundedBox(x, y, width, height, radius) {
    g.beginPath();
    g.roundRect(x, y, width, height, radius);
  }

  const titleLines = linesFor(result.name, textWidth, titleFont);
  const descriptionLines = linesFor(result.description, textWidth, bodyFont);
  const titleY = top + 44;
  const descriptionY = titleY + titleLines.length * 52 + 20;
  const imageRowHeight = Math.max(portraitHeight, descriptionY - top + descriptionLines.length * bodyLineHeight);
  const noteGap = 20, notePadding = 24;
  const noteWidth = (contentWidth - noteGap) / 2;
  const noteLines = [result.superpower, result.wish].map((text) =>
    linesFor(text, noteWidth - 2 * notePadding, bodyFont),
  );
  const noteHeight = 2 * notePadding + bodyLineHeight + Math.max(...noteLines.map((lines) => lines.length)) * bodyLineHeight;
  const notesY = top + imageRowHeight + 28;
  const panelBottom = notesY + noteHeight + padding;
  const height = panelBottom + 48;
  canvas.height = Math.round(height * resolutionScale);
  g.scale(resolutionScale, resolutionScale);
  g.imageSmoothingQuality = "high";

  const background = g.createLinearGradient(0, 0, width, height);
  background.addColorStop(0, "#e7dcfa");
  background.addColorStop(1, "#dce7fa");
  g.fillStyle = background;
  g.fillRect(0, 0, width, height);
  g.textBaseline = "top";
  drawLines([campaign], left, 65, 36, campaignFont);
  g.drawImage(logo, width - 128, 40, 80, 80);

  roundedBox(panelX, panelY, panelWidth, panelBottom - panelY, 40);
  g.fillStyle = "#fff";
  g.fill();
  g.save();
  roundedBox(left, top, portraitWidth, portraitHeight, 24);
  g.clip();
  g.drawImage(portrait, left, top, portraitWidth, portraitHeight);
  g.restore();
  drawLines([eyebrow], textX, top, bodyLineHeight, bodyFont, secondary);
  drawLines(titleLines, textX, titleY, 52, titleFont);
  drawLines(descriptionLines, textX, descriptionY, bodyLineHeight, bodyFont);

  noteLines.forEach((lines, index) => {
    const x = left + index * (noteWidth + noteGap);
    roundedBox(x, notesY, noteWidth, noteHeight, 24);
    g.strokeStyle = "#ff0032";
    g.lineWidth = 2;
    g.stroke();
    drawLines([quizNoteTitles[index]], x + notePadding, notesY + notePadding, bodyLineHeight, labelFont);
    drawLines(lines, x + notePadding, notesY + notePadding + bodyLineHeight, bodyLineHeight, bodyFont);
  });
  return canvas.toDataURL("image/png");
}
async function forecastPostcard(frequency, prediction) {
  const c = document.createElement("canvas");
  c.width = 1080;
  c.height = 1350;
  const g = c.getContext("2d");
  await Promise.all([
    document.fonts.load("500 144px Wide", String(frequency)),
    document.fonts.load("500 66px Text", prediction),
  ]);
  const gradient = g.createLinearGradient(0, 0, c.width, c.height);
  gradient.addColorStop(0, "#ff0032");
  gradient.addColorStop(1, "#8f0a3a");
  g.fillStyle = gradient;
  g.fillRect(0, 0, c.width, c.height);

  g.strokeStyle = "#ffffff30";
  g.lineWidth = 3;
  for (let radius = 80; radius <= 520; radius += 55) {
    g.beginPath();
    g.arc(960, 170, radius, Math.PI * 0.55, Math.PI * 1.05);
    g.stroke();
  }

  g.textBaseline = "top";
  g.fillStyle = "#fff";
  g.font = "500 44px Wide";
  g.fillText("НА ЧАСТОТЕ BRAIN", 90, 112);
  g.font = "500 144px Wide";
  g.fillText(String(frequency), 90, 232);
  g.font = "500 48px Text";
  g.fillText("FM", 90, 394);

  g.font = "500 66px Text";
  let line = "";
  let y = 552;
  for (const word of prediction.split(" ")) {
    const next = line ? line + " " + word : word;
    if (line && g.measureText(next).width > 900) {
      g.fillText(line, 90, y);
      line = word;
      y += 86;
    } else {
      line = next;
    }
  }
  g.fillText(line, 90, y);

  g.fillStyle = "#fffd";
  g.font = "500 38px Text";
  g.fillText("Новогодняя распаковка 2027", 90, 1226);
  return c.toDataURL("image/png");
}
export async function picture(day, o) {
  if (day === 1) return quizPostcard(quizResults[o.i]);
  if (day === 3) return forecastPostcard(forecastStations[o.i].frequency, o.text);
  const c = document.createElement("canvas");
  c.width = 900;
  c.height = 1200;
  const g = c.getContext("2d");
  await document.fonts.ready;
  g.drawImage(await image(ART["img/p13/" + backgrounds[o.bg || 0] + ".webp"]), 0, 0, c.width, c.height);
  g.textBaseline = "top";
  function wrap(t, x, y, width, size) {
    g.fillStyle = "#fff";
    g.font = "500 " + size + "px Wide";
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
  }
  wrap("НОВОГОДНЯЯ РАСПАКОВКА", 48, 38, 435, 35);
  g.drawImage(await image(ART["img/kv/mts-logo.webp"]), c.width - 128, 38, 80, 80);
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
  g.drawImage(photo, (900 - pw) / 2, o.cutout ? 960 - ph : 576 - ph / 2, pw, ph);
  g.restore();
  g.shadowColor = "#443e95";
  g.shadowBlur = 14;
  wrap(captions[o.tx].toUpperCase(), 44, 1010, 812, 48);
  return c.toDataURL("image/jpeg", 0.93);
}
