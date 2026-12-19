function smoothstep(value, low, high) {
  const t = Math.max(0, Math.min(1, (value - low) / (high - low)));
  return t * t * (3 - 2 * t);
}

export function portraitSupport({ foreground, width, height }) {
  const mask = new Uint8Array(foreground.length);
  const component = new Int32Array(foreground.length);
  const minimum = Math.max(8, Math.ceil(foreground.length * 0.0025));
  const bounds = { left: width, top: height, right: -1, bottom: -1 };
  let end = 0;
  const add = (i) => {
    if (mask[i] || foreground[i] < 0.55) return;
    mask[i] = 1;
    component[end++] = i;
  };
  for (let i = 0; i < mask.length; i++) {
    end = 0;
    add(i);
    let confident = 0;
    for (let head = 0; head < end; head++) {
      const position = component[head], x = position % width;
      if (foreground[position] >= 0.8) confident++;
      if (x > 0) add(position - 1);
      if (x + 1 < width) add(position + 1);
      if (position >= width) add(position - width);
      if (position + width < mask.length) add(position + width);
    }
    if (end < minimum || confident < end * 0.15) continue;
    for (let j = 0; j < end; j++) {
      const position = component[j], x = position % width, y = Math.floor(position / width);
      mask[position] = 2;
      bounds.left = Math.min(bounds.left, x);
      bounds.top = Math.min(bounds.top, y);
      bounds.right = Math.max(bounds.right, x);
      bounds.bottom = Math.max(bounds.bottom, y);
    }
  }
  return { mask, bounds: bounds.right < 0 ? null : bounds };
}

export function portraitMatte({ foreground, apparel, width }, { mask }) {
  const person = new Uint8ClampedArray(mask.length);
  const clothes = new Uint8ClampedArray(mask.length);
  for (let i = 0; i < person.length; i++) {
    const x = i % width;
    // Keep the interior opaque and feather only around the supported silhouette.
    const left = x > 0 && mask[i - 1] === 2, right = x + 1 < width && mask[i + 1] === 2;
    const above = mask[i - width] === 2, below = mask[i + width] === 2;
    const inside = mask[i] === 2 && left && right && above && below;
    const edge = mask[i] === 0 && (left || right || above || below);
    const alpha = inside ? 1 : mask[i] === 2 || edge ? smoothstep(foreground[i], 0.28, 0.75) : 0;
    person[i] = 255 * alpha;
    clothes[i] = 255 * (1 - smoothstep(apparel[i], 0.46, 0.85) * alpha);
  }
  return { person, clothes };
}

function colorWeight(pixels, p, guide, g) {
  const r = pixels[p] - guide[g], green = pixels[p + 1] - guide[g + 1], b = pixels[p + 2] - guide[g + 2];
  return 1 / (1 + (r * r + green * green + b * b) / 3072);
}

// Upsample the model mask using the original colors as a guide along the contour.
export function applyPortraitAlpha(photo, guide, mask) {
  const { data: pixels, width, height } = photo;
  const { data: colors, width: mw, height: mh } = guide;
  for (let y = 0; y < height; y++) {
    const v = Math.max(0, Math.min(mh - 1, (y + 0.5) * mh / height - 0.5));
    const row = Math.floor(v), bottom = Math.min(row + 1, mh - 1), dy = v - row;
    for (let x = 0; x < width; x++) {
      const u = Math.max(0, Math.min(mw - 1, (x + 0.5) * mw / width - 0.5));
      const column = Math.floor(u), right = Math.min(column + 1, mw - 1), dx = u - column;
      const tl = row * mw + column, tr = row * mw + right, bl = bottom * mw + column, br = bottom * mw + right;
      const at = (y * width + x) * 4;
      const a = mask[tl], b = mask[tr], c = mask[bl], d = mask[br];
      let alpha = a;
      if (a !== b || a !== c || a !== d) {
        const wtl = (1 - dx) * (1 - dy) * colorWeight(pixels, at, colors, tl * 4);
        const wtr = dx * (1 - dy) * colorWeight(pixels, at, colors, tr * 4);
        const wbl = (1 - dx) * dy * colorWeight(pixels, at, colors, bl * 4);
        const wbr = dx * dy * colorWeight(pixels, at, colors, br * 4);
        alpha = (a * wtl + b * wtr + c * wbl + d * wbr) / (wtl + wtr + wbl + wbr);
      }
      pixels[at + 3] *= alpha / 255;
    }
  }
}
