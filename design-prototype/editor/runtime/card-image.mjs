import sharp from "sharp";
import { clippedEdgeRun } from "../../card-framing.mjs";

const options = { limitInputPixels: 2048 ** 2 };
const usableColorAlpha = 48;

function nearbyClothing(pixel, mask, photo, edited, width, height) {
  const x = pixel % width, y = Math.floor(pixel / width);
  for (let distance = 1; distance <= 3; distance++) {
    for (let dy = -distance; dy <= distance; dy++) {
      const dx = distance - Math.abs(dy), row = y + dy;
      if (row < 0 || row >= height) continue;
      const left = row * width + x - dx, right = row * width + x + dx;
      if (x >= dx && mask[left] < 96 && photo[left * 4 + 3] > 15 && edited[left * 4 + 3] >= usableColorAlpha) return left;
      if (x + dx < width && mask[right] < 96 && photo[right * 4 + 3] > 15 && edited[right * 4 + 3] >= usableColorAlpha) return right;
    }
  }
  return -1;
}

function subjectBounds(pixels, width, height, margin = 2) {
  let left = width, top = height, right = -1, bottom = -1, opaque = 0;
  for (let i = 0; i < width * height; i++) {
    if (pixels[i * 4 + 3] < 128) continue;
    const x = i % width, y = Math.floor(i / width);
    left = Math.min(left, x); right = Math.max(right, x);
    top = Math.min(top, y); bottom = Math.max(bottom, y);
    opaque++;
  }
  if (!opaque) return null;
  // Keep the antialiased edge outside the solid silhouette.
  left = Math.max(0, left - margin); top = Math.max(0, top - margin);
  right = Math.min(width - 1, right + margin); bottom = Math.min(height - 1, bottom + margin);
  return { left, top, width: right - left + 1, height: bottom - top + 1, opaque };
}

function silhouetteOverlap(first, second) {
  let intersection = 0, union = 0;
  for (let alpha = 3; alpha < first.length; alpha += 4) {
    const original = first[alpha] >= 128, candidate = second[alpha] >= 128;
    if (original && candidate) intersection++;
    if (original || candidate) union++;
  }
  return union ? intersection / union : 0;
}

async function alignClothing(photo, edited, width, height) {
  const original = subjectBounds(photo, width, height), candidate = subjectBounds(edited, width, height);
  if (!original || !candidate || candidate.opaque > width * height * 0.9) return edited;
  const sx = original.width / candidate.width, sy = original.height / candidate.height;
  const drift = Math.max(Math.abs(original.left - candidate.left) / width, Math.abs(original.top - candidate.top) / height,
    Math.abs(sx - 1), Math.abs(sy - 1));
  // The provider may recenter or zoom a cutout despite the requested crop.
  // Only align genuinely transparent, similarly proportioned silhouettes.
  if (drift < 0.04 || Math.abs(sx / sy - 1) > 0.2 || sx < 0.5 || sy < 0.5 || sx > 2 || sy > 2) return edited;
  const overlap = silhouetteOverlap(photo, edited);
  // An isolated opaque pixel must not move an already aligned subject.
  if (overlap >= 0.98) return edited;
  const aligned = await sharp(edited, { raw: { width, height, channels: 4 } })
    .extract({ left: candidate.left, top: candidate.top, width: candidate.width, height: candidate.height })
    .resize(original.width, original.height, { fit: "fill" })
    .extend({ left: original.left, top: original.top, right: width - original.left - original.width,
      bottom: height - original.top - original.height, background: { r: 0, g: 0, b: 0, alpha: 0 } }).raw().toBuffer();
  return silhouetteOverlap(photo, aligned) > overlap ? aligned : edited;
}

export async function mergeCardClothing(source, edited, trimRegion) {
  const { data: photo, info: { width, height } } = await sharp(source.photo, options)
    .ensureAlpha().toColourspace("srgb").raw().toBuffer({ resolveWithObject: true });
  const [{ data: mask, info: maskInfo }, candidate] = await Promise.all([
    sharp(source.mask, options).removeAlpha().toColourspace("b-w").raw().toBuffer({ resolveWithObject: true }),
    sharp(edited, options).resize(width, height, { fit: "cover" })
      .ensureAlpha().toColourspace("srgb").raw().toBuffer(),
  ]);
  if (maskInfo.width !== width || maskInfo.height !== height ||
      mask.length * 4 !== photo.length || candidate.length !== photo.length) throw Error("Размер маски не совпадает с фото");
  const clothes = await alignClothing(photo, candidate, width, height);

  if (trimRegion) {
    if (!Array.isArray(trimRegion) || trimRegion.length !== 4 ||
        !trimRegion.every(n => Number.isInteger(n) && n >= 0 && n <= 1000)) throw Error("Область контура некорректна");
    const [left, top, right, bottom] = trimRegion.map((value, i) => Math.round(value * (i % 2 ? height : width) / 1000));
    for (let y = top; y < bottom; y++) {
      for (let x = left; x < right; x++) {
        const alpha = (y * width + x) * 4 + 3;
        // The repair may remove background within the diagnosed region; it cannot extend the silhouette.
        photo[alpha] = Math.min(photo[alpha], clothes[alpha]);
      }
    }
  }

  let garment = 0, missing = 0;
  for (let pixel = 0; pixel < mask.length; pixel++) {
    const alpha = pixel * 4 + 3;
    if (mask[pixel] > 64 || photo[alpha] < 224) continue;
    garment++;
    if (clothes[alpha] < usableColorAlpha) missing++;
  }
  if (missing > Math.max(8, garment * 0.05)) {
    throw Object.assign(Error("Обработанное фото не заполняет маску одежды"),
      { code: "CARD_MASK_MISMATCH", missingPercent: Math.round(100 * missing / garment) });
  }

  for (let pixel = 0; pixel < mask.length; pixel++) {
    const offset = pixel * 4;
    const weight = (255 - mask[pixel]) / 255;
    if (!weight || !photo[offset + 3]) continue;
    const index = clothes[offset + 3] >= usableColorAlpha
      ? pixel : nearbyClothing(pixel, mask, photo, clothes, width, height);
    if (index < 0) {
      // A hole in the edited layer must not expose the original garment.
      photo[offset + 3] = Math.round(photo[offset + 3] * (1 - weight));
      continue;
    }
    // The source matte owns opacity. Use the edited color at its edges, too.
    for (let channel = 0; channel < 3; channel++) {
      photo[offset + channel] = Math.round(photo[offset + channel] * (1 - weight) +
        clothes[index * 4 + channel] * weight);
    }
  }
  return sharp(photo, { raw: { width, height, channels: 4 } }).png().toBuffer();
}

export async function cardReviewPreview(image) {
  const input = sharp(image, options);
  const { width, height } = await input.metadata();
  const scale = Math.min(1, 640 / Math.max(width, height));
  return input.resize(Math.max(32, Math.round(width * scale)), Math.max(32, Math.round(height * scale)), { fit: "fill" })
    .flatten({ background: "#c5bff3" }).png().toBuffer();
}

export async function prepareCardOutpaint(image) {
  const { data, info: { width, height } } = await sharp(image, options)
    .ensureAlpha().toColourspace("srgb").raw().toBuffer({ resolveWithObject: true });
  const subject = subjectBounds(data, width, height, 0);
  if (!subject || Math.min(subject.width, subject.height) < 32) return null;
  const { left, top } = subject;
  const right = left + subject.width - 1;
  const depth = Math.max(3, Math.round(subject.width * 0.008));
  const cuts = [];
  for (const [x, direction] of [[left, -1], [right, 1]]) {
    const run = clippedEdgeRun(data, top * width + x, subject.height, width, -direction * depth);
    // Restrict the repair to substantial cuts below the upper part of the portrait.
    if (run && run.start >= subject.height * 0.36) {
      cuts.push({ x, direction, top: top + run.start, bottom: top + run.end });
    }
  }
  if (!cuts.length) return null;
  const padding = Math.ceil(Math.min(subject.width * 0.24, subject.height * 0.21));
  const inset = Math.ceil(subject.height * 0.035);
  const leftPad = cuts.some(cut => cut.direction < 0) ? Math.max(0, padding - left) : 0;
  const rightPad = cuts.some(cut => cut.direction > 0) ? Math.max(0, padding - (width - 1 - right)) : 0;
  const outputWidth = width + leftPad + rightPad;
  const size = Math.max(outputWidth, height) + 2 * inset;
  if (size > 2048) return null;
  const x = Math.floor((size - outputWidth) / 2) + leftPad;
  const y = Math.floor((size - height) / 2);
  const padded = await sharp(image, options).flatten({ background: "#ffffff" })
    .extend({ left: x, right: size - width - x, top: y, bottom: size - height - y, background: "#ffffff" })
    .png().toBuffer();
  const previewSize = Math.min(size, 1024);
  const preview = await sharp(padded, options).resize(previewSize, previewSize).png().toBuffer();
  return { image, preview, cuts, subject, x, y, size, padding, outputWidth, leftPad, width, height };
}

function outpaintRows(original, generated, frame, cut) {
  const { width, size, padding, x, y } = frame;
  const rows = new Uint16Array(cut.bottom - cut.top);
  let joined = 0;
  for (let row = cut.top; row < cut.bottom; row++) {
    const seam = ((row + y) * size + x + cut.x) * 4;
    const old = (row * width + cut.x) * 4;
    if (generated[seam + 3] < 128) continue;
    let difference = 0;
    for (let c = 0; c < 3; c++) difference += Math.abs(original[old + c] - generated[seam + c]);
    if (difference > 180) continue;
    let count = 0;
    while (count < padding && generated[seam + (count + 1) * cut.direction * 4 + 3] >= 24) count++;
    // Reaching the far edge would introduce another straight cut.
    if (count === padding) return null;
    rows[row - cut.top] = count;
    if (count >= 2) joined++;
  }
  return joined >= rows.length * 0.7 ? rows : null;
}

export async function mergeCardOutpaint(frame, edited) {
  const { width, height, outputWidth, leftPad, size, x, y, subject } = frame;
  const { width: editWidth, height: editHeight } = await sharp(edited, options).metadata();
  if (editWidth !== editHeight) return null;
  const cutout = await removeCardBackdrop(edited);
  const [original, generated] = await Promise.all([
    sharp(frame.image, options).ensureAlpha().toColourspace("srgb").raw().toBuffer(),
    sharp(cutout, options).resize(size, size).ensureAlpha().toColourspace("srgb").raw().toBuffer(),
  ]);
  let intersection = 0, union = 0;
  for (let row = subject.top; row < subject.top + subject.height; row++) {
    for (let column = subject.left; column < subject.left + subject.width; column++) {
      const old = original[(row * width + column) * 4 + 3] >= 128;
      const next = generated[((row + y) * size + column + x) * 4 + 3] >= 128;
      if (old && next) intersection++;
      if (old || next) union++;
    }
  }
  if (intersection < union * 0.9) return null;
  const patches = frame.cuts.map(cut => ({ cut, rows: outpaintRows(original, generated, frame, cut) }))
    .filter(patch => patch.rows);
  if (!patches.length) return null;
  const result = Buffer.alloc(outputWidth * height * 4);
  for (let row = 0; row < height; row++) {
    original.copy(result, (row * outputWidth + leftPad) * 4, row * width * 4, (row + 1) * width * 4);
  }
  // Use only pieces connected to the old edge. Keep every visible pixel of the first portrait.
  const blend = Math.max(3, Math.round(subject.height * 0.008));
  let added = 0;
  for (const { cut, rows } of patches) {
    for (let i = 0; i < rows.length; i++) {
      const row = cut.top + i;
      const seam = (row * outputWidth + leftPad + cut.x) * 4;
      const generatedSeam = ((row + y) * size + x + cut.x) * 4;
      for (let d = 1; d <= rows[i]; d++) {
        const offset = d * cut.direction * 4;
        const to = seam + offset, from = generatedSeam + offset;
        if (result[to + 3]) continue;
        const weight = Math.min(1, d / blend);
        for (let c = 0; c < 3; c++) result[to + c] = Math.round(result[seam + c] * (1 - weight) + generated[from + c] * weight);
        result[to + 3] = Math.round(generated[from + 3] * Math.min(1, (i + 1) / blend, (rows.length - i) / blend));
        added++;
      }
    }
  }
  return added ? sharp(result, { raw: { width: outputWidth, height, channels: 4 } }).png().toBuffer() : null;
}

export async function removeCardBackdrop(image) {
  const { data, info: { width, height } } = await sharp(image, options)
    .ensureAlpha().toColourspace("srgb").raw().toBuffer({ resolveWithObject: true });
  const size = width * height;
  const outside = new Uint8Array(size);
  const queue = new Uint32Array(size);
  let end = 0, transparentEdge = 0;
  const enqueueWhite = (i) => {
    const p = i * 4;
    if (outside[i] || Math.min(data[p], data[p + 1], data[p + 2]) < 250) return;
    outside[i] = 1;
    queue[end++] = i;
  };
  const checkEdge = (i) => {
    if (data[i * 4 + 3] < 8) transparentEdge++;
    enqueueWhite(i);
  };
  for (let x = 0; x < width; x++) {
    checkEdge(x);
    checkEdge(size - width + x);
  }
  for (let y = 1; y < height - 1; y++) {
    checkEdge(y * width);
    checkEdge(y * width + width - 1);
  }
  const invalidBackdrop = () => Object.assign(Error("Не удалось отделить фон обработанного фото"), { code: "CARD_BACKDROP_INVALID" });
  if (transparentEdge < Math.max(4, (width + height) / 8)) {
    // Key only the near-white region connected to the outside of the generated portrait.
    // An enclosed white patch can be clothing or an accessory.
    for (let head = 0; head < end; head++) {
      const i = queue[head], x = i % width;
      if (x > 0) enqueueWhite(i - 1);
      if (x + 1 < width) enqueueWhite(i + 1);
      if (i >= width) enqueueWhite(i - width);
      if (i + width < size) enqueueWhite(i + width);
    }
    if (end < width + height) throw invalidBackdrop();
    for (let i = 0; i < size; i++) {
      const p = i * 4, x = i % width;
      if (outside[i]) {
        data[p + 3] = 0;
        continue;
      }
      if (!(x > 0 && outside[i - 1] || x + 1 < width && outside[i + 1] ||
          outside[i - width] || outside[i + width])) continue;
      const min = Math.min(data[p], data[p + 1], data[p + 2]);
      const max = Math.max(data[p], data[p + 1], data[p + 2]);
      if (min <= 210 || max - min > 18) continue;
      // Remove white contamination from the existing antialiased boundary.
      const alpha = (250 - min) / 40;
      for (let c = 0; c < 3; c++) data[p + c] = Math.max(0, Math.round(255 + (data[p + c] - 255) / alpha));
      data[p + 3] = Math.round(data[p + 3] * alpha);
    }
  }
  if ((subjectBounds(data, width, height)?.opaque ?? 0) < size * 0.01) throw invalidBackdrop();
  return sharp(data, { raw: { width, height, channels: 4 } }).png().toBuffer();
}
