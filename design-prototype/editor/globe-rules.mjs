export const globeColumns = 5;
export const globeRows = 4;
export const globePieceCount = globeColumns * globeRows;
export const legacyGlobePieceCount = 6 * globeRows;

export function newGlobeOrder(randomIndex = size => Math.floor(Math.random() * size), count = globePieceCount) {
  const pieces = Array.from({ length: count }, (_, id) => id);
  for (let i = pieces.length - 1; i > 0; i--) {
    const j = randomIndex(i + 1);
    [pieces[i], pieces[j]] = [pieces[j], pieces[i]];
  }
  return pieces;
}

export function validGlobeSolution(placements, count) {
  return (count === globePieceCount || count === legacyGlobePieceCount) &&
    Array.isArray(placements) && placements.length === count &&
    placements.every((piece, index) => Number.isInteger(piece) && piece === index);
}
