import { FilesetResolver, ImageSegmenter, PoseLandmarker } from "@mediapipe/tasks-vision";
import {
  applyPortraitAlpha, clearPortraitBackdrop, portraitMatte, portraitSupport, reconcilePortraitBackdrop, tightenPortraitEdge, protectLowerGarments,
} from "./card-matte.js";

const assets = process.env.RADIO_CARD_PHOTO_ASSETS;
const payloadLimit = 3 * 1024 * 1024;
let model, poseModel;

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

function poseLandmarker() {
  return poseModel ??= FilesetResolver.isSimdSupported()
    .then(simd => PoseLandmarker.createFromOptions(simd ? assets.simd : assets.fallback, {
      baseOptions: { modelAssetPath: assets.pose, delegate: "CPU" },
      runningMode: "IMAGE", numPoses: 7,
      minPoseDetectionConfidence: 0.35, minPosePresenceConfidence: 0.35,
    })).catch(() => {
      poseModel = null;
      throw Error("Не удалось загрузить обработку одежды. Попробуй ещё раз.");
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
    const protectedAreas = new Float32Array(apparel.length);
    // Keep face, body skin and hair protected across all detail passes.
    for (const index of [1, 2, 3]) {
      const confidence = confidenceMasks[index]?.getAsFloat32Array();
      if (!confidence) continue;
      for (let i = 0; i < protectedAreas.length; i++) protectedAreas[i] = Math.max(protectedAreas[i], confidence[i]);
    }
    const otherAreas = new Float32Array(confidenceMasks[5]?.getAsFloat32Array() ?? apparel.length);
    scores = { foreground, apparel, protectedAreas, otherAreas, width, height };
  });
  if (!scores) throw Error("Не удалось выделить человека. Попробуй загрузить другое фото.");
  return scores;
}

function refineWidePortrait(engine, image, { foreground, apparel, protectedAreas, otherAreas, width, height }, { left, top, right, bottom }, feet) {
  const w = right - left, h = bottom - top;
  const tileWidth = Math.ceil(w * 0.62);
  const stride = w - tileWidth;
  const sampleWeights = new Float32Array(foreground.length);
  const people = new Float32Array(foreground.length);
  const garments = new Float32Array(foreground.length);
  const protectedScores = new Float32Array(foreground.length);
  const otherScores = new Float32Array(foreground.length);
  const proposed = new Float32Array(foreground);
  for (const shift of [0, stride]) {
    const tile = predict(engine, image, {
      x: (left + shift) * image.width / width, y: top * image.height / height,
      w: tileWidth * image.width / width, h: h * image.height / height,
    });
    for (let y = top; y < bottom; y++) {
      const row = Math.floor((y - top + 0.5) * tile.height / h) * tile.width;
      for (let x = 0; x < tileWidth; x++) {
        const weight = Math.min(1, (x + 1) / 12, (tileWidth - x) / 12);
        const at = y * width + left + shift + x;
        const sample = row + Math.floor((x + 0.5) * tile.width / tileWidth);
        sampleWeights[at] += weight;
        people[at] += tile.foreground[sample] * weight;
        garments[at] += tile.apparel[sample] * weight;
        protectedScores[at] += tile.protectedAreas[sample] * weight;
        otherScores[at] += tile.otherAreas[sample] * weight;
      }
    }
  }
  for (let i = 0; i < foreground.length; i++) {
    const weight = sampleWeights[i];
    if (weight < 0.4) continue;
    protectedAreas[i] = Math.max(protectedAreas[i], protectedScores[i] / weight * 0.9);
    otherAreas[i] = (otherAreas[i] + otherScores[i] / weight) / 2;
    // A close crop can lose a held object that the full frame sees clearly.
    if (foreground[i] >= 0.75 && foreground[i] - apparel[i] >= 0.37) continue;
    const subject = people[i] / weight;
    const preserve = i >= feet * width ? 0.65 : 0.24;
    if (subject < foreground[i]) proposed[i] = foreground[i] * preserve + subject * (1 - preserve);
    apparel[i] = (apparel[i] + garments[i] / weight) / 2;
  }
  reconcilePortraitBackdrop(foreground, proposed, width);
}

function refine(engine, image) {
  const scores = predict(engine, image);
  const { foreground, apparel, protectedAreas, otherAreas, width, height } = scores;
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
      protectedAreas[i] = Math.max(protectedAreas[i], detail.protectedAreas[j] * 0.9);
      otherAreas[i] = otherAreas[i] * 0.35 + detail.otherAreas[j] * 0.65;
    }
  }
  const wide = (bounds.right - bounds.left) > (bounds.bottom - bounds.top) * 1.10;
  if (wide) refineWidePortrait(engine, image, scores, { left, top, right, bottom },
    Math.floor(bounds.bottom - (bounds.bottom - bounds.top) * 0.14));
  // On full-height portraits, another close view helps distinguish dark jacket fabric from objects.
  if (image.height > image.width * 1.15 && (bottom - top) / height > 0.72) {
    const upperHeight = Math.ceil(h * 0.65);
    const upper = predict(engine, image, {
      x: left * image.width / width, y: top * image.height / height,
      w: w * image.width / width, h: upperHeight * image.height / height,
    });
    for (let y = top; y < top + upperHeight; y++) {
      const sy = Math.floor((y - top + 0.5) * upper.height / upperHeight);
      for (let x = left; x < right; x++) {
        const sx = Math.floor((x - left + 0.5) * upper.width / w);
        const i = y * width + x, j = sy * upper.width + sx;
        protectedAreas[i] = Math.max(protectedAreas[i], upper.protectedAreas[j] * 0.9);
        if (upper.apparel[j] > 0.40 && upper.otherAreas[j] < 0.18) {
          foreground[i] = Math.max(foreground[i], upper.foreground[j] * 0.95);
          apparel[i] = Math.max(apparel[i], upper.apparel[j] * 0.9);
          otherAreas[i] = otherAreas[i] * 0.3 + upper.otherAreas[j] * 0.7;
        }
      }
    }
  }
  for (let i = 0; i < protectedAreas.length; i++) protectedAreas[i] = Math.max(protectedAreas[i], otherAreas[i]);
  const support = portraitSupport(scores);
  return { ...portraitMatte(scores, support), foreground, protectedAreas, width, height, wide };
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
  const guidePixels = guideContext.getImageData(0, 0, guide.width, guide.height);
  clearPortraitBackdrop(matte, guidePixels);
  if (!matte.wide) tightenPortraitEdge(matte);
  const pose = await poseLandmarker();
  pose.detect(original, ({ landmarks }) => protectLowerGarments(matte, landmarks, width / height));
  const selected = matte.clothes.reduce((count, value) => count + (value < 128 ? 1 : 0), 0);
  if (selected < matte.clothes.length * 0.008) throw Error("Не удалось выделить одежду. Выбери фото, где хорошо виден человек.");
  const clothes = canvas(width, height), clothesContext = clothes.getContext("2d");
  const maskPixels = clothesContext.createImageData(width, height);
  const pixels = originalContext.getImageData(0, 0, width, height);
  applyPortraitAlpha(pixels, guidePixels, matte.person, matte.clothes, maskPixels.data, matte.protectedAreas);
  originalContext.putImageData(pixels, 0, 0);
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

export async function prepareOriginalCardPhoto(url) {
  const image = new Image();
  image.src = url;
  await image.decode();
  let scale = Math.min(1, 1500 / Math.max(image.naturalWidth, image.naturalHeight));
  for (let attempt = 0; attempt < 5; attempt++, scale *= 0.8) {
    const width = Math.round(image.naturalWidth * scale), height = Math.round(image.naturalHeight * scale);
    if (Math.min(width, height) < 32) break;
    const photo = canvas(width, height);
    photo.getContext("2d").drawImage(image, 0, 0, width, height);
    const encoded = photo.toDataURL("image/png");
    if ((encoded.length - 22) * 0.75 <= payloadLimit) return { photo: encoded };
  }
  throw Error("Не удалось подготовить фото. Выбери снимок другого размера.");
}
