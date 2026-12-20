export const globeColumns = 6;
export const globeRows = 4;
export const globePieceCount = globeColumns * globeRows;

export function newGlobeOrder(randomIndex = size => Math.floor(Math.random() * size)) {
  const pieces = Array.from({ length: globePieceCount }, (_, id) => id);
  for (let i = pieces.length - 1; i > 0; i--) {
    const j = randomIndex(i + 1);
    [pieces[i], pieces[j]] = [pieces[j], pieces[i]];
  }
  return pieces;
}

export function validGlobeSolution(placements) {
  return Array.isArray(placements) && placements.length === globePieceCount &&
    placements.every((piece, index) => Number.isInteger(piece) && piece === index);
}
