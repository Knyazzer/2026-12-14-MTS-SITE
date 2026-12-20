export const pairCount = 5;

export function newPairDeck(randomIndex = (size) => Math.floor(Math.random() * size)) {
  const cards = Array.from({ length: pairCount * 2 }, (_, index) => index % pairCount);
  for (let i = cards.length - 1; i > 0; i--) {
    const j = randomIndex(i + 1);
    [cards[i], cards[j]] = [cards[j], cards[i]];
  }
  return cards;
}

export function validPairSolution(deck, matches) {
  if (!Array.isArray(deck) || deck.length !== pairCount * 2 ||
    !Array.isArray(matches) || matches.length !== pairCount) return false;
  const used = new Set();
  for (const pair of matches) {
    if (!Array.isArray(pair) || pair.length !== 2) return false;
    const [a, b] = pair;
    if (![a, b].every(index => Number.isInteger(index) && index >= 0 && index < deck.length) ||
      a === b || used.has(a) || used.has(b) || deck[a] !== deck[b]) return false;
    used.add(a);
    used.add(b);
  }
  return used.size === deck.length;
}
