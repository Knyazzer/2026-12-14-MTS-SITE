export function clippedEdgeRun(data, start, length, stride, inward) {
  const minimumRun = Math.max(4, Math.ceil(length * 0.16));
  let innerRun = 0, edgeRun = 0, longestEdgeRun = 0, edgeEnd = 0, best;
  for (let i = 0; i <= length; i++) {
    const pixel = start + i * stride;
    if (i < length && data[(pixel + inward) * 4 + 3] >= 128) {
      innerRun++;
      edgeRun = data[pixel * 4 + 3] >= 128 ? edgeRun + 1 : 0;
      if (edgeRun > longestEdgeRun) {
        longestEdgeRun = edgeRun;
        edgeEnd = i + 1;
      }
    } else {
      // Rounded contours widen quickly a few pixels inside the silhouette.
      if (longestEdgeRun >= minimumRun && longestEdgeRun >= innerRun * 0.75 &&
          (!best || longestEdgeRun > best.end - best.start)) {
        best = { start: edgeEnd - longestEdgeRun, end: edgeEnd };
      }
      innerRun = edgeRun = longestEdgeRun = 0;
    }
  }
  return best;
}
