import { FilesetResolver, ImageSegmenter } from "@mediapipe/tasks-vision";

const assets = process.env.RADIO_CARD_PHOTO_ASSETS;
const payloadLimit = 3 * 1024 * 1024;
let model;

function segmenter() {
  return model ??= FilesetResolver.isSimdSupported()
    .then((simd) => ImageSegmenter.createFromOptions(simd ? assets.simd : assets.fallback, {
      baseOptions: { modelAssetPath: assets.model, delegate: "CPU" },
      runningMode: "IMAGE",
      outputCategoryMask: true,
      outputConfidenceMasks: false,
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

function masksFor(engine, image) {
  let masks;
  engine.segment(image, ({ categoryMask }) => {
    if (!categoryMask) return;
    const { width, height } = categoryMask;
    const person = canvas(width, height), clothes = canvas(width, height);
    const personContext = person.getContext("2d"), clothesContext = clothes.getContext("2d");
    const personPixels = personContext.createImageData(width, height), clothesPixels = clothesContext.createImageData(width, height);
    const labels = categoryMask.getAsUint8Array();
    let selected = 0;
    for (let i = 0; i < labels.length; i++) {
      const offset = i * 4;
      const apparel = labels[i] === 4;
      if (apparel) selected++;
      personPixels.data[offset + 3] = labels[i] > 0 && labels[i] <= 5 ? 255 : 0;
      clothesPixels.data[offset] = clothesPixels.data[offset + 1] = clothesPixels.data[offset + 2] = apparel ? 0 : 255;
      clothesPixels.data[offset + 3] = 255;
    }
    if (selected < labels.length * 0.008) return;
    personContext.putImageData(personPixels, 0, 0);
    clothesContext.putImageData(clothesPixels, 0, 0);
    masks = { person, clothes };
  });
  if (!masks) throw Error("Не удалось выделить одежду. Выбери фото, где хорошо виден человек.");
  return masks;
}

export async function prepareCardPhoto(url) {
  const image = new Image();
  image.src = url;
  await image.decode();
  const engine = await segmenter();
  let scale = Math.min(1, 1500 / Math.max(image.naturalWidth, image.naturalHeight));
  const width = Math.round(image.naturalWidth * scale), height = Math.round(image.naturalHeight * scale);
  if (Math.min(width, height) < 32) throw Error("Выбери фото, на котором человек занимает больше места в кадре.");
  const original = canvas(width, height);
  original.getContext("2d").drawImage(image, 0, 0, width, height);
  const { person, clothes } = masksFor(engine, original);
  scale = 1;
  for (let attempt = 0; attempt < 5; attempt++, scale *= 0.8) {
    const w = Math.round(width * scale), h = Math.round(height * scale);
    if (Math.min(w, h) < 32) break;
    const photo = canvas(w, h), mask = canvas(w, h);
    const ctx = photo.getContext("2d");
    ctx.drawImage(original, 0, 0, w, h);
    ctx.globalCompositeOperation = "destination-in";
    ctx.drawImage(person, 0, 0, w, h);
    mask.getContext("2d").drawImage(clothes, 0, 0, w, h);
    const prepared = { photo: photo.toDataURL("image/png"), mask: mask.toDataURL("image/png") };
    if ((prepared.photo.length + prepared.mask.length - 44) * 0.75 <= payloadLimit) return prepared;
  }
  throw Error("Фото слишком большое для обработки. Выбери снимок меньшего размера.");
}
