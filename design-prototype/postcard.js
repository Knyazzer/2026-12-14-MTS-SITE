import { backgrounds, captions } from "./content.js";

// Coordinates in the Figma PDF. The decorative layer is exported at the same scale.
const page = { width: 1088.1445, height: 1450.8594 };
const scene = { x: 54.98, y: 204.025, size: 981.545, border: 7 };
const photoFrame = { x: scene.x + scene.border, y: scene.y + scene.border, size: scene.size - 2 * scene.border };
const group = { width: 712, height: 797, center: 564, bottom: 1134.5 };
const groundShadow = { x: 176.17, y: 1039.23, width: 762.48, height: 115.84 };
const caption = { x: 46.1045, firstBaseline: 1295.137, lineHeight: 76, font: "500 69px Wide" };
const firstLineWords = [1, 3, 1];

export function portraitBounds({ data, width, height }) {
  let left = width, top = height, right = -1, bottom = -1;
  let solidLeft = width, solidTop = height, solidRight = -1, solidBottom = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const alpha = data[(y * width + x) * 4 + 3];
      if (alpha < 24) continue;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
      if (alpha >= 128) {
        solidLeft = Math.min(solidLeft, x);
        solidRight = Math.max(solidRight, x);
        solidTop = Math.min(solidTop, y);
        solidBottom = Math.max(solidBottom, y);
      }
    }
  }
  if (right < 0) return null;
  const bounds = { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
  const solidWidth = solidRight - solidLeft + 1, solidHeight = solidBottom - solidTop + 1;
  if (solidWidth < 3 || solidHeight < 3) return bounds;

  // The cut may sit inside a transparent margin added by the model.
  const depth = Math.min(3, Math.floor(Math.min(solidWidth, solidHeight) / 2));
  const clipped = (start, length, stride, inward) => {
    const minimumRun = Math.max(4, Math.ceil(length * 0.16));
    let innerRun = 0, edgeRun = 0, longestEdgeRun = 0;
    for (let i = 0; i <= length; i++) {
      const pixel = start + i * stride;
      if (i < length && data[(pixel + inward) * 4 + 3] >= 128) {
        innerRun++;
        edgeRun = data[pixel * 4 + 3] >= 128 ? edgeRun + 1 : 0;
        longestEdgeRun = Math.max(longestEdgeRun, edgeRun);
      } else {
        // A rounded edge widens quickly a few pixels inside the silhouette.
        if (longestEdgeRun >= minimumRun && longestEdgeRun >= innerRun * 0.75) return true;
        innerRun = edgeRun = longestEdgeRun = 0;
      }
    }
    return false;
  };
  return {
    ...bounds,
    clippedLeft: clipped(solidTop * width + solidLeft, solidHeight, width, depth),
    clippedRight: clipped(solidTop * width + solidRight, solidHeight, width, -depth),
    clippedTop: clipped(solidTop * width + solidLeft, solidWidth, 1, depth * width),
    clippedBottom: clipped(solidBottom * width + solidLeft, solidWidth, 1, -depth * width),
  };
}

function visibleBounds(photo) {
  const width = photo.naturalWidth, height = photo.naturalHeight;
  const scale = Math.min(1, 512 / Math.max(width, height));
  const sample = document.createElement("canvas");
  sample.width = Math.max(1, Math.round(width * scale));
  sample.height = Math.max(1, Math.round(height * scale));
  const ctx = sample.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(photo, 0, 0, sample.width, sample.height);
  const bounds = portraitBounds(ctx.getImageData(0, 0, sample.width, sample.height));
  if (!bounds) return { x: 0, y: 0, width, height };
  const dx = width / sample.width, dy = height / sample.height;
  return { ...bounds, x: bounds.x * dx, y: bounds.y * dy, width: bounds.width * dx, height: bounds.height * dy };
}

export function placeCardPhoto(crop, cutout) {
  const { x: frameLeft, y: frameTop, size: inner } = photoFrame;
  const frameRight = frameLeft + inner, frameBottom = frameTop + inner;
  const cropped = crop.clippedLeft || crop.clippedRight || crop.clippedTop || crop.clippedBottom;
  const wide = cutout && !cropped && crop.width / crop.height >= 0.75;
  const maxWidth = cropped ? inner : wide ? group.width : inner - 24;
  const maxHeight = cropped ? inner : wide ? group.height : cutout ? 895 : inner - 24;
  const fitScale = Math.min(maxWidth / crop.width, maxHeight / crop.height);
  const widthScale = inner / crop.width;
  const headroom = crop.clippedTop ? 0 : inner * 0.015;
  // On a bust already cut at the bottom, move both side cuts to the frame.
  // Limit the zoom so at least the upper 60% of the portrait stays visible.
  const fillSides = crop.clippedLeft && crop.clippedRight && crop.clippedBottom && widthScale > fitScale &&
    inner - headroom >= crop.height * widthScale * 0.6;
  const scale = fillSides ? widthScale : fitScale;
  const width = crop.width * scale, height = crop.height * scale;
  const center = cutout ? group.center : scene.x + scene.size / 2;
  const bottom = wide ? group.bottom : cutout ? frameBottom
    : scene.y + (scene.size + height) / 2;
  const x = crop.clippedLeft && !crop.clippedRight ? frameLeft
    : crop.clippedRight && !crop.clippedLeft ? frameRight - width
    : cropped ? frameLeft + (inner - width) / 2 : center - width / 2;
  const y = fillSides ? frameTop + headroom : crop.clippedTop ? frameTop : bottom - height;
  return { x, y, width, height, wide };
}

function drawPhoto(ctx, photo, cutout, shadow) {
  const crop = cutout ? visibleBounds(photo)
    : { x: 0, y: 0, width: photo.naturalWidth, height: photo.naturalHeight };
  const { x, y, width, height, wide } = placeCardPhoto(crop, cutout);

  ctx.save();
  ctx.beginPath();
  ctx.rect(photoFrame.x, photoFrame.y, photoFrame.size, photoFrame.size);
  ctx.clip();
  if (wide) {
    const shadowScale = width / group.width;
    ctx.globalCompositeOperation = "darken";
    ctx.drawImage(shadow, group.center + (groundShadow.x - group.center) * shadowScale,
      group.bottom + (groundShadow.y - group.bottom) * shadowScale,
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
