import { quizNoteTitles, quizResults, backgrounds, captions, bands, fm } from "./content";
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
  const link = document.createElement("a");
  link.download = name;
  link.href = url;
  link.hidden = true;
  document.body.append(link);
  link.click();
  link.remove();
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
  const [portrait, logo] = await Promise.all([
    image(ART[result.image]),
    image(ART["img/kv/mts-logo.webp"]),
    document.fonts.load('400 28px Text', result.description),
    document.fonts.load('400 48px Wide', result.name),
  ]);
  const canvas = document.createElement("canvas");
  canvas.width = 1080;
  const g = canvas.getContext("2d");
  const ink = "#1d2023", secondary = "#626c77";
  const panelX = 48, panelY = 154, panelWidth = 984, padding = 36;
  const left = panelX + padding, top = panelY + padding, contentWidth = panelWidth - 2 * padding;
  const portraitWidth = 360;
  const portraitHeight = Math.round(portraitWidth * portrait.naturalHeight / portrait.naturalWidth);
  const textWidth = contentWidth - portraitWidth - padding;
  const textX = left + portraitWidth + padding;
  const titleFont = "400 48px Wide";
  const bodyFont = "400 28px Text";
  const noteFont = "400 27px Text";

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

  function roundedBox(x, y, width, height, radius, color) {
    g.beginPath();
    g.roundRect(x, y, width, height, radius);
    g.fillStyle = color;
    g.fill();
  }

  const titleLines = linesFor(result.name, textWidth, titleFont);
  const descriptionLines = linesFor(result.description, textWidth, bodyFont);
  const titleY = top + 44;
  const descriptionY = titleY + titleLines.length * 52 + 20;
  const imageRowHeight = Math.max(portraitHeight, descriptionY - top + descriptionLines.length * 39);
  const noteGap = 20, notePadding = 24;
  const noteWidth = (contentWidth - noteGap) / 2;
  const noteLines = [result.superpower, result.wish].map((text) =>
    linesFor(text, noteWidth - 2 * notePadding, noteFont),
  );
  const noteHeight = 2 * notePadding + 40 + Math.max(...noteLines.map((lines) => lines.length)) * 37;
  const notesY = top + imageRowHeight + 28;
  const panelBottom = notesY + noteHeight + padding;
  canvas.height = panelBottom + 48;

  const background = g.createLinearGradient(0, 0, canvas.width, canvas.height);
  background.addColorStop(0, "#e7dcfa");
  background.addColorStop(1, "#dce7fa");
  g.fillStyle = background;
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.textBaseline = "top";
  drawLines(["НОВОГОДНЯЯ РАСПАКОВКА"], left, 65, 38, "400 32px Wide");
  g.drawImage(logo, canvas.width - 128, 40, 80, 80);

  roundedBox(panelX, panelY, panelWidth, panelBottom - panelY, 40, "#fff");
  const portraitY = top + (imageRowHeight - portraitHeight) / 2;
  g.save();
  g.beginPath();
  g.roundRect(left, portraitY, portraitWidth, portraitHeight, 24);
  g.clip();
  g.drawImage(portrait, left, portraitY, portraitWidth, portraitHeight);
  g.restore();
  drawLines(["Твой новогодний персонаж"], textX, top, 32, "400 24px Text", secondary);
  drawLines(titleLines, textX, titleY, 52, titleFont);
  drawLines(descriptionLines, textX, descriptionY, 39, bodyFont);

  noteLines.forEach((lines, index) => {
    const x = left + index * (noteWidth + noteGap);
    roundedBox(x, notesY, noteWidth, noteHeight, 24, "#f2f3f7");
    g.strokeStyle = "#bcc3d080";
    g.lineWidth = 1;
    g.stroke();
    drawLines([quizNoteTitles[index]], x + notePadding, notesY + notePadding, 32, "400 24px Text", secondary);
    drawLines(lines, x + notePadding, notesY + notePadding + 40, 37, noteFont);
  });
  return canvas.toDataURL("image/png");
}
export async function picture(day, o) {
  if (day === 1) return quizPostcard(quizResults[o.i]);
  const w = day === 6 ? 900 : 1080,
    h = day === 6 ? 1200 : 1350,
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
    g.fillStyle = "#283fcf";
    g.beginPath();
    g.roundRect(65, 298, 950, 470, 40);
    g.fill();
    wrap(fm[o.i] + " FM", 115, 410, 850, 102);
    wrap("НА ЧАСТОТЕ BRAIN", 115, 578, 850, 46);
    g.fillStyle = "#fff";
    g.beginPath();
    g.roundRect(48, 924, 984, h - 980, 38);
    g.fill();
    const y = wrap(bands[o.i].toUpperCase(), 94, 976, 900, 49, "#212347");
    wrap(o.text, 94, y + 24, 880, 34, "#1d2023", false);
  }
  return c.toDataURL(day === 6 ? "image/jpeg" : "image/png", 0.93);
}
