import sharp from "sharp";

const options = { limitInputPixels: 2048 ** 2 };

export async function mergeCardClothing(source, edited) {
  const { data: photo, info: { width, height } } = await sharp(source.photo, options)
    .ensureAlpha().toColourspace("srgb").raw().toBuffer({ resolveWithObject: true });
  const [mask, clothes] = await Promise.all([
    sharp(source.mask, options).removeAlpha().toColourspace("b-w").raw().toBuffer(),
    sharp(edited, options).resize(width, height, { fit: "cover" })
      .ensureAlpha().toColourspace("srgb").raw().toBuffer(),
  ]);
  if (mask.length * 4 !== photo.length || clothes.length !== photo.length) throw Error("Размер маски не совпадает с фото");
  for (let pixel = 0; pixel < mask.length; pixel++) {
    const offset = pixel * 4;
    const alpha = (255 - mask[pixel]) * clothes[offset + 3] / 65025;
    if (!alpha || !photo[offset + 3]) continue;
    for (let channel = offset; channel < offset + 3; channel++) {
      photo[channel] = Math.round(photo[channel] * (1 - alpha) + clothes[channel] * alpha);
    }
  }
  return sharp(photo, { raw: { width, height, channels: 4 } }).png().toBuffer();
}
