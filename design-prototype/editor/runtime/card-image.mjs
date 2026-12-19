import sharp from "sharp";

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

export async function mergeCardClothing(source, edited) {
  const { data: photo, info: { width, height } } = await sharp(source.photo, options)
    .ensureAlpha().toColourspace("srgb").raw().toBuffer({ resolveWithObject: true });
  const [{ data: mask, info: maskInfo }, clothes] = await Promise.all([
    sharp(source.mask, options).removeAlpha().toColourspace("b-w").raw().toBuffer({ resolveWithObject: true }),
    sharp(edited, options).resize(width, height, { fit: "cover" })
      .ensureAlpha().toColourspace("srgb").raw().toBuffer(),
  ]);
  if (maskInfo.width !== width || maskInfo.height !== height ||
      mask.length * 4 !== photo.length || clothes.length !== photo.length) throw Error("Размер маски не совпадает с фото");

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
