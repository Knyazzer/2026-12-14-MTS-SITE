export const warmRoundCount = 3;

export function newWarmPlan(randomIndex = size => Math.floor(Math.random() * size)) {
  return Array.from({ length: warmRoundCount }, (_, round) => ({
    target: randomIndex(3),
    swaps: Array.from({ length: 4 + round * 2 }, () => {
      const first = randomIndex(3);
      return [first, (first + 1 + randomIndex(2)) % 3];
    }),
  }));
}

export function warmOrder(swaps) {
  const order = [0, 1, 2];
  for (const [first, second] of swaps) {
    [order[first], order[second]] = [order[second], order[first]];
  }
  return order;
}

export function validWarmSolution(plan, picks) {
  return Array.isArray(picks) && picks.length === warmRoundCount &&
    plan.length === warmRoundCount &&
    plan.every(({ target, swaps }, index) => Number.isInteger(picks[index]) &&
      picks[index] >= 0 && picks[index] < 3 && warmOrder(swaps)[picks[index]] === target);
}
