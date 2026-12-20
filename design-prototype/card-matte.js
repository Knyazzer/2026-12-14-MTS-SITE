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

export function portraitMatte({ foreground, apparel, protectedAreas, width }, { mask }) {
  const person = new Uint8ClampedArray(mask.length);
  const clothes = new Uint8ClampedArray(mask.length);
  for (let i = 0; i < person.length; i++) {
    const x = i % width;
    // Keep the interior opaque and feather only around the supported silhouette.
    const left = x > 0 && mask[i - 1] === 2, right = x + 1 < width && mask[i + 1] === 2;
    const above = mask[i - width] === 2, below = mask[i + width] === 2;
    const inside = mask[i] === 2 && left && right && above && below;
    const edge = mask[i] === 0 && (left || right || above || below);
    const alpha = inside ? 1 : mask[i] === 2 || edge ? smoothstep(foreground[i], 0.30, 0.75) : 0;
    person[i] = 255 * alpha;
    // Clothing describes which color to use. The silhouette determines its opacity separately.
    const protection = 1 - smoothstep(protectedAreas?.[i] ?? 0, 0.18, 0.40);
    const clothing = alpha > 0.06 ? smoothstep(apparel[i] / Math.max(0.35, foreground[i]), 0.38, 0.65) * protection : 0;
    clothes[i] = 255 * (1 - clothing);
  }
  return { person, clothes };
}

// A crop may lose a laptop or a hand surrounded by a visible subject.
export function reconcilePortraitBackdrop(foreground, proposed, width) {
  const outside = new Uint8Array(foreground.length);
  const queue = new Int32Array(foreground.length);
  let tail = 0;
  for (let i = 0; i < foreground.length; i++) {
    if (foreground[i] >= 0.25) continue;
    outside[i] = 1;
    queue[tail++] = i;
  }
  const add = (i) => {
    if (outside[i] || proposed[i] >= 0.55) return;
    outside[i] = 1;
    queue[tail++] = i;
  };
  for (let head = 0; head < tail; head++) {
    const i = queue[head], x = i % width;
    if (x > 0) add(i - 1);
    if (x + 1 < width) add(i + 1);
    if (i >= width) add(i - width);
    if (i + width < foreground.length) add(i + width);
  }
  for (let i = 0; i < foreground.length; i++) {
    const x = i % width;
    if (outside[i] || (x > 0 && outside[i - 1]) || (x + 1 < width && outside[i + 1]) ||
        outside[i - width] || outside[i + width]) foreground[i] = proposed[i];
  }
}

// Limit translucent protrusions that have no confident foreground behind them.
export function tightenPortraitEdge({ person, clothes, foreground, width, height }) {
  const support = Uint8Array.from(foreground, (score, i) => score >= 0.86 && person[i] ? 0 : 255);
  const steps = Math.max(2, Math.round(Math.max(width, height) / 160));
  for (let i = 0; i < support.length; i++) {
    const x = i % width;
    if (x > 0) support[i] = Math.min(support[i], support[i - 1] + 1);
    if (i >= width) support[i] = Math.min(support[i], support[i - width] + 1);
  }
  for (let i = support.length - 1; i >= 0; i--) {
    const x = i % width;
    if (x + 1 < width) support[i] = Math.min(support[i], support[i + 1] + 1);
    if (i + width < support.length) support[i] = Math.min(support[i], support[i + width] + 1);
    if (support[i] <= steps || !person[i]) continue;
    const edge = 1 - smoothstep(support[i], steps, 3 * steps);
    person[i] *= Math.max(edge, smoothstep(foreground[i], 0.70, 0.86));
    if (person[i] <= 15) clothes[i] = 255;
  }
}

function colorDistance(a, p, b, q) {
  const red = a[p] - b[q], green = a[p + 1] - b[q + 1], blue = a[p + 2] - b[q + 2];
  return red * red + green * green + blue * blue;
}

// Follow a smooth backdrop through areas the model has joined to the subject.
export function clearPortraitBackdrop({ person, clothes, foreground }, { data, width, height }) {
  const seed = new Int32Array(person.length).fill(-1);
  const queue = new Int32Array(person.length);
  const distance = new Uint8Array(person.length);
  let tail = 0;
  for (let i = 0; i < person.length; i++) {
    if (person[i] > 4 || foreground[i] >= 0.18) continue;
    seed[i] = i;
    queue[tail++] = i;
  }
  const extend = (from, to) => {
    if (seed[to] >= 0) return;
    const background = seed[from] * 4;
    const lightest = Math.max(data[background], data[background + 1], data[background + 2]);
    const darkest = Math.min(data[background], data[background + 1], data[background + 2]);
    const quiet = darkest >= 102 && lightest - darkest < 34;
    if (!quiet || (darkest >= 230 && foreground[to] >= 0.40) || distance[from] >= 15 ||
        colorDistance(data, from * 4, data, to * 4) > 289 ||
        colorDistance(data, background, data, to * 4) > 1444) return;
    seed[to] = seed[from];
    distance[to] = distance[from] + 1;
    queue[tail++] = to;
    person[to] = 0;
    clothes[to] = 255;
  };
  for (let head = 0; head < tail; head++) {
    const i = queue[head], x = i % width;
    if (x > 0) extend(i, i - 1);
    if (x + 1 < width) extend(i, i + 1);
    if (i >= width) extend(i, i - width);
    if (i + width < width * height) extend(i, i + width);
  }
}

function colorWeight(pixels, p, guide, g) {
  return 1 / (1 + colorDistance(pixels, p, guide, g) / 3072);
}

// Upsample the model mask using the original colors as a guide along the contour.
export function applyPortraitAlpha(photo, guide, mask, clothesMask, editPixels, protectedAreas) {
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
      let clothing = clothesMask?.[tl] ?? 255;
      if (a !== b || a !== c || a !== d ||
          (clothesMask && (clothing !== clothesMask[tr] || clothing !== clothesMask[bl] || clothing !== clothesMask[br]))) {
        const wtl = (1 - dx) * (1 - dy) * colorWeight(pixels, at, colors, tl * 4);
        const wtr = dx * (1 - dy) * colorWeight(pixels, at, colors, tr * 4);
        const wbl = (1 - dx) * dy * colorWeight(pixels, at, colors, bl * 4);
        const wbr = dx * dy * colorWeight(pixels, at, colors, br * 4);
        const total = wtl + wtr + wbl + wbr;
        alpha = (a * wtl + b * wtr + c * wbl + d * wbr) / total;
        if (clothesMask) {
          clothing = (clothing * wtl + clothesMask[tr] * wtr + clothesMask[bl] * wbl + clothesMask[br] * wbr) / total;
        }
        // Remove the old background color from mixed edge pixels using nearby transparent samples.
        if (alpha >= 16 && alpha < 250) {
          const ba = a <= 4 ? wtl : 0, bb = b <= 4 ? wtr : 0, bc = c <= 4 ? wbl : 0, bd = d <= 4 ? wbr : 0;
          const background = ba + bb + bc + bd;
          if (background > total * 0.08) {
            const strength = Math.min(1, (255 - alpha) / alpha);
            for (let channel = 0; channel < 3; channel++) {
              const oldColor = (colors[tl * 4 + channel] * ba + colors[tr * 4 + channel] * bb +
                colors[bl * 4 + channel] * bc + colors[br * 4 + channel] * bd) / background;
              pixels[at + channel] += (pixels[at + channel] - oldColor) * strength;
            }
          }
        }
      }
      pixels[at + 3] *= alpha / 255;
      if (editPixels) {
        const nearest = Math.round(v) * mw + Math.round(u);
        const value = pixels[at + 3] > 15 && (protectedAreas?.[nearest] ?? 0) < 0.40 ? clothing : 255;
        editPixels[at] = editPixels[at + 1] = editPixels[at + 2] = value;
        editPixels[at + 3] = 255;
      }
    }
  }
}


// Compare limbs in source-image proportions, regardless of the model's mask size.
function segmentDistanceSquared(x, y, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const length = dx * dx + dy * dy;
  const t = length ? Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / length)) : 0;
  return (x - a.x - t * dx) ** 2 + (y - a.y - t * dy) ** 2;
}

export function protectLowerGarments({ clothes, protectedAreas, width, height }, poses, aspect = width / height) {
  const subjects = poses.flatMap(points => {
    const [leftShoulder, rightShoulder, leftHip, rightHip] = [11, 12, 23, 24].map(i => points[i]);
    if (![leftShoulder, rightShoulder, leftHip, rightHip].every(point =>
      point && Number.isFinite(point.x) && Number.isFinite(point.y))) return [];
    const scaled = points.map(point => ({ x: point.x * aspect, y: point.y, visibility: point.visibility ?? 1 }));
    const midpoint = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
    const shoulder = midpoint(scaled[11], scaled[12]), hip = midpoint(scaled[23], scaled[24]);
    const dx = hip.x - shoulder.x, dy = hip.y - shoulder.y;
    const torso = Math.hypot(dx, dy);
    if (torso < 0.02) return [];
    const axisX = dx / torso, axisY = dy / torso;
    const project = point => point.x * axisX + point.y * axisY;
    const waist = Math.min(project(scaled[23]), project(scaled[24])) + torso * 0.14;
    const segments = [[shoulder, hip]];
    for (const [a, b] of [[11, 13], [13, 15], [12, 14], [14, 16], [23, 25], [25, 27], [24, 26], [26, 28]]) {
      if (scaled[a] && scaled[b] && scaled[a].visibility > 0.25 && scaled[b].visibility > 0.25)
        segments.push([scaled[a], scaled[b]]);
    }
    const reach = Math.max(torso * 0.85, Math.abs(scaled[11].x - scaled[12].x) * 0.9, 0.04);
    return [{ segments, axisX, axisY, waist, reachSquared: reach ** 2 }];
  });
  for (let i = 0; i < clothes.length; i++) {
    if (clothes[i] === 255) continue;
    const x = (i % width + 0.5) * aspect / width, y = (Math.floor(i / width) + 0.5) / height;
    let owner = null, nearest = Infinity;
    for (const subject of subjects) {
      let distance = Infinity;
      for (const [a, b] of subject.segments) distance = Math.min(distance, segmentDistanceSquared(x, y, a, b));
      if (distance < nearest && distance <= subject.reachSquared) {
        nearest = distance;
        owner = subject;
      }
    }
    if (!owner || x * owner.axisX + y * owner.axisY >= owner.waist) {
      clothes[i] = 255;
      protectedAreas[i] = 1;
    }
  }
}
