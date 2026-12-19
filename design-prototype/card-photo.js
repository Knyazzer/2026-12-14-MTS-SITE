import { FilesetResolver, ImageSegmenter } from "@mediapipe/tasks-vision";
import { applyPortraitAlpha, portraitMatte, portraitSupport } from "./card-matte.js";

const assets = process.env.RADIO_CARD_PHOTO_ASSETS;
const payloadLimit = 3 * 1024 * 1024;
let model;

function segmenter() {
  return model ??= FilesetResolver.isSimdSupported()
    .then((simd) => ImageSegmenter.createFromOptions(simd ? assets.simd : assets.fallback, {
      baseOptions: { modelAssetPath: assets.model, delegate: "CPU" },
      runningMode: "IMAGE",
      outputCategoryMask: false,
      outputConfidenceMasks: true,
    })).catch(() => {
      model = null;
      throw Error("Не удалось загрузить обработку фото. Проверь связь и попробуй ещё раз.");
    });
}

function canvas(width, height) {
  const image = document.createElement("canvas");
  image.width = width;
  image.height = height;
  return image;
}

function predict(engine, image, { x = 0, y = 0, w = image.width, h = image.height, mirror = false } = {}) {
  const scale = Math.min(1, 512 / Math.max(w, h));
  const input = canvas(Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale)));
  const context = input.getContext("2d");
  if (mirror) {
    context.translate(input.width, 0);
    context.scale(-1, 1);
  }
  context.drawImage(image, x, y, w, h, 0, 0, input.width, input.height);
  let scores;
  engine.segment(input, ({ confidenceMasks }) => {
    const background = confidenceMasks?.[0], clothing = confidenceMasks?.[4];
    if (!background || !clothing) return;
    const { width, height } = background;
    const outside = background.getAsFloat32Array();
    const apparel = new Float32Array(clothing.getAsFloat32Array());
    const foreground = Float32Array.from(outside, (value) => 1 - value);
    scores = { foreground, apparel, width, height };
  });
  if (!scores) throw Error("Не удалось выделить человека. Попробуй загрузить другое фото.");
  return scores;
}

function refine(engine, image) {
  const scores = predict(engine, image);
  const { foreground, apparel, width, height } = scores;
  const { bounds, mask } = portraitSupport(scores);
  if (!bounds) throw Error("Не удалось выделить человека. Выбери фото, где он хорошо виден.");
  const marginX = Math.max(width * 0.06, (bounds.right - bounds.left + 1) * 0.16);
  const marginY = Math.max(height * 0.06, (bounds.bottom - bounds.top + 1) * 0.16);
  const left = Math.max(0, Math.floor(bounds.left - marginX));
  const top = Math.max(0, Math.floor(bounds.top - marginY));
  const right = Math.min(width, Math.ceil(bounds.right + 1 + marginX));
  const bottom = Math.min(height, Math.ceil(bounds.bottom + 1 + marginY));
  const w = right - left, h = bottom - top;
  const detail = predict(engine, image, {
    x: left * image.width / width, y: top * image.height / height,
    w: w * image.width / width, h: h * image.height / height, mirror: true,
  });
  // Keep the full-frame context and give the more detailed portrait view more weight.
  for (let y = top; y < bottom; y++) {
    const sy = Math.floor((y - top + 0.5) * detail.height / h) * detail.width;
    for (let x = left; x < right; x++) {
      const sx = detail.width - 1 - Math.floor((x - left + 0.5) * detail.width / w);
      const i = y * width + x, j = sy + sx;
      const full = foreground[i];
      const focused = detail.foreground[j];
      // Extend into confidently classified background only when the detail pass is confident.
      const closeup = full < 0.18 && focused < 0.90 ? full : full * 0.40 + focused * 0.60;
      foreground[i] = mask[i] === 2 && full >= 0.83 ? Math.max(closeup, full * 0.92) : closeup;
      apparel[i] = apparel[i] * 0.35 + detail.apparel[j] * 0.65;
    }
  }
  const support = portraitSupport(scores);
  const { person, clothes } = portraitMatte(scores, support);
  const selected = clothes.reduce((count, value) => count + (value < 128 ? 1 : 0), 0);
  if (selected < clothes.length * 0.008) throw Error("Не удалось выделить одежду. Выбери фото, где хорошо виден человек.");
  return { person, clothes, width, height };
}

export async function prepareCardPhoto(url) {
  const image = new Image();
  image.src = url;
  await image.decode();
  const engine = await segmenter();
  let scale = Math.min(1, 1500 / Math.max(image.naturalWidth, image.naturalHeight));
  const width = Math.round(image.naturalWidth * scale), height = Math.round(image.naturalHeight * scale);
  if (Math.min(width, height) < 32) throw Error("Выбери фото, на котором человек занимает больше места в кадре.");
  const original = canvas(width, height), originalContext = original.getContext("2d");
  originalContext.drawImage(image, 0, 0, width, height);
  const matte = refine(engine, original);
  const guide = canvas(matte.width, matte.height), guideContext = guide.getContext("2d");
  guideContext.drawImage(original, 0, 0, guide.width, guide.height);
  const pixels = originalContext.getImageData(0, 0, width, height);
  applyPortraitAlpha(pixels, guideContext.getImageData(0, 0, guide.width, guide.height), matte.person);
  originalContext.putImageData(pixels, 0, 0);
  const clothes = canvas(matte.width, matte.height), clothesContext = clothes.getContext("2d");
  const maskPixels = clothesContext.createImageData(clothes.width, clothes.height);
  for (let i = 0; i < matte.clothes.length; i++) {
    const offset = i * 4;
    maskPixels.data[offset] = maskPixels.data[offset + 1] = maskPixels.data[offset + 2] = matte.clothes[i];
    maskPixels.data[offset + 3] = 255;
  }
  clothesContext.putImageData(maskPixels, 0, 0);
  scale = 1;
  for (let attempt = 0; attempt < 5; attempt++, scale *= 0.8) {
    const w = Math.round(width * scale), h = Math.round(height * scale);
    if (Math.min(w, h) < 32) break;
    const photo = canvas(w, h), mask = canvas(w, h);
    photo.getContext("2d").drawImage(original, 0, 0, w, h);
    mask.getContext("2d").drawImage(clothes, 0, 0, w, h);
    const prepared = { photo: photo.toDataURL("image/png"), mask: mask.toDataURL("image/png") };
    if ((prepared.photo.length + prepared.mask.length - 44) * 0.75 <= payloadLimit) return prepared;
  }
  throw Error("Фото слишком большое для обработки. Выбери снимок меньшего размера.");
}
