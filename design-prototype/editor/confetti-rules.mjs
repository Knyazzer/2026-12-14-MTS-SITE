export const confettiGoal = 12;
export const confettiDuration = 15000;
export const confettiMissLimit = 3;

export function newConfettiPlan(randomIndex = size => Math.floor(Math.random() * size)) {
  const plan = [];
  let time = 0, lastRedLane = -1;
  for (let id = 0; time < confettiDuration - 700; id++) {
    const color = [1, 3].includes(id % 5) ? 0 : 1 + randomIndex(3);
    let lane = randomIndex(7);
    if (color === 0) {
      if (Math.abs(lane - lastRedLane) < 2) lane = (lastRedLane + 3 + randomIndex(2)) % 7;
      lastRedLane = lane;
    }
    const fallDuration = 3100 + randomIndex(1000);
    plan.push({
      id, color, delay: time, duration: color === 0 ? Math.round(fallDuration / .85) : fallDuration,
      x: 54 + lane * 82 + randomIndex(25) - 12,
      size: color === 0 ? 50 + randomIndex(8) : 33 + randomIndex(15),
      phase: randomIndex(628) / 100,
      angle: (randomIndex(220) - 110) / 100,
    });
    time += 240 + randomIndex(70);
  }
  return plan;
}

export function validConfettiSolution(plan, caught) {
  if (!Array.isArray(plan) || !Array.isArray(caught) || caught.length !== confettiGoal) return false;
  const seen = new Set();
  for (const point of caught) {
    const item = plan.find(p => p.id === point?.id);
    if (!item || item.color !== 0 || seen.has(item.id) || !Number.isFinite(point.at) ||
      point.at < item.delay || point.at > item.delay + item.duration || point.at > confettiDuration) return false;
    seen.add(item.id);
  }
  const finishedAt = Math.max(...caught.map(point => point.at));
  return missedConfetti(plan, caught, finishedAt) < confettiMissLimit;
}

export function missedConfetti(plan, caught, elapsed) {
  const collected = new Set(caught.map(point => point.id));
  return plan.filter(item => item.color === 0 && !collected.has(item.id) &&
    elapsed > item.delay + item.duration).length;
}
