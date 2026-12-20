import { backgrounds, captions } from "./content";

// Coordinates in the Figma PDF. The decorative layer is exported at the same scale.
const page = { width: 1088.1445, height: 1450.8594 };
const scene = { x: 54.98, y: 204.025, size: 981.545, border: 7 };
const group = { width: 712, height: 797, center: 564, bottom: 1134.5 };
const groundShadow = { x: 176.17, y: 1039.23, width: 762.48, height: 115.84 };
const caption = { x: 46.1045, firstBaseline: 1295.137, lineHeight: 76, font: "500 69px Wide" };
const firstLineWords = [1, 3, 1];

function visibleBounds(photo) {
  const width = photo.naturalWidth, height = photo.naturalHeight;
  const scale = Math.min(1, 512 / Math.max(width, height));
  const sample = document.createElement("canvas");
  sample.width = Math.max(1, Math.round(width * scale));
  sample.height = Math.max(1, Math.round(height * scale));
  const ctx = sample.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(photo, 0, 0, sample.width, sample.height);
  const { data } = ctx.getImageData(0, 0, sample.width, sample.height);
  const { width: sw, height: sh } = sample;
  // A substantial solid run along the input edge indicates a cropped subject.
  const clipped = (length, index) => {
    let run = 0;
    for (let i = 0; i < length; i++) {
      run = data[index(i) * 4 + 3] >= 128 ? run + 1 : 0;
      if (run >= Math.max(3, length * 0.06)) return true;
    }
    return false;
  };
  let left = sample.width, top = sample.height, right = -1, bottom = -1;
  for (let y = 0; y < sample.height; y++) {
    for (let x = 0; x < sample.width; x++) {
      if (data[(y * sample.width + x) * 4 + 3] < 24) continue;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
  }
  if (right < 0) return { x: 0, y: 0, width, height };
  const dx = width / sample.width, dy = height / sample.height;
  return {
    x: left * dx, y: top * dy,
    width: (right - left + 1) * dx, height: (bottom - top + 1) * dy,
    clippedLeft: clipped(sh, i => i * sw),
    clippedRight: clipped(sh, i => i * sw + sw - 1),
    clippedTop: clipped(sw, i => i),
    clippedBottom: clipped(sw, i => (sh - 1) * sw + i),
  };
}

function drawPhoto(ctx, photo, cutout, shadow) {
  const crop = cutout ? visibleBounds(photo)
    : { x: 0, y: 0, width: photo.naturalWidth, height: photo.naturalHeight };
  const inner = scene.size - 2 * scene.border;
  const frameLeft = scene.x + scene.border, frameTop = scene.y + scene.border;
  const frameRight = frameLeft + inner, frameBottom = frameTop + inner;
  const cropped = crop.clippedLeft || crop.clippedRight || crop.clippedTop || crop.clippedBottom;
  const wide = cutout && !cropped && crop.width / crop.height >= 0.75;
  const maxWidth = cropped ? inner : wide ? group.width : inner - 24;
  const maxHeight = cropped ? inner : wide ? group.height : cutout ? 895 : inner - 24;
  let scale = Math.min(maxWidth / crop.width, maxHeight / crop.height);
  if (crop.clippedLeft && crop.clippedRight) scale = Math.max(scale, inner / crop.width);
  if (crop.clippedTop && crop.clippedBottom) scale = Math.max(scale, inner / crop.height);
  const width = crop.width * scale, height = crop.height * scale;
  const center = cutout ? group.center : scene.x + scene.size / 2;
  const bottom = wide ? group.bottom : cutout ? frameBottom
    : scene.y + (scene.size + height) / 2;
  const x = crop.clippedLeft ? frameLeft : crop.clippedRight ? frameRight - width
    : cropped ? frameLeft + (inner - width) / 2 : center - width / 2;
  const y = crop.clippedTop || height > inner ? frameTop : bottom - height;

  ctx.save();
  ctx.beginPath();
  ctx.rect(scene.x + scene.border, scene.y + scene.border, inner, inner);
  ctx.clip();
  if (wide) {
    const shadowScale = width / group.width;
    ctx.globalCompositeOperation = "darken";
    ctx.drawImage(shadow, center + (groundShadow.x - group.center) * shadowScale,
      bottom + (groundShadow.y - group.bottom) * shadowScale,
      groundShadow.width * shadowScale, groundShadow.height * shadowScale);
    ctx.globalCompositeOperation = "source-over";
  }
  ctx.drawImage(photo, crop.x, crop.y, crop.width, crop.height, x, y, width, height);
  ctx.restore();
}

export async function renderPhotoCard(options, assets, loadImage) {
  const index = captions[options.tx] ? options.tx : 0;
  const slogan = captions[index].toUpperCase();
  const [photo, scenery, frame, shadow] = await Promise.all([
    loadImage(options.photo),
    loadImage(assets["img/p13/" + (backgrounds[options.bg] ?? backgrounds[0]) + ".webp"]),
    loadImage(assets["img/p13/card-frame.webp"]),
    options.cutout ? loadImage(assets["img/p13/card-shadow.webp"]) : null,
    document.fonts.load(caption.font, slogan),
  ]);
  const canvas = document.createElement("canvas");
  canvas.width = 900;
  canvas.height = 1200;
  const ctx = canvas.getContext("2d");
  ctx.scale(canvas.width / page.width, canvas.height / page.height);
  ctx.imageSmoothingQuality = "high";
  const backdrop = ctx.createLinearGradient(-506.91, 1174.48, 544.32, 1864.52);
  backdrop.addColorStop(0, "#c4b2f0");
  backdrop.addColorStop(1, "#b5c1f6");
  ctx.fillStyle = backdrop;
  ctx.fillRect(0, 0, page.width, page.height);
  ctx.drawImage(scenery, scene.x, scene.y, scene.size, scene.size);
  ctx.drawImage(frame, 0, 0, page.width, page.height);
  drawPhoto(ctx, photo, options.cutout, shadow);

  const words = slogan.split(" "), first = firstLineWords[index];
  ctx.fillStyle = "#fff";
  ctx.font = caption.font;
  ctx.textBaseline = "alphabetic";
  ctx.fillText(words.slice(0, first).join(" "), caption.x, caption.firstBaseline);
  ctx.fillText(words.slice(first).join(" "), caption.x, caption.firstBaseline + caption.lineHeight);
  return canvas.toDataURL("image/jpeg", 0.93);
}
