const flags = ["starsWon", "confettiWon", "warmWon", "globeWon", "pairsWon"];

export function gameRewardValues(value = process.env.MTS_GAME_REWARD_GROUPS) {
  if (!value) return {};
  if (!/^\d{2}(,\d{2}){4}$/.test(value)) throw new Error("MTS_GAME_REWARD_GROUPS: нужны пять пар цифр через запятую");
  const groups = value.split(',');
  return Object.fromEntries(flags.map((flag, index) => [flag, groups[index]]));
}

export function rewardGroupsForWins(wins, values = gameRewardValues()) {
  return Object.fromEntries(Object.entries(values).filter(([flag]) =>
    wins.has(flag.replace(/Won$/, "Win"))));
}

export function gameRewardPreviewMeta() {
  return '<meta name="radio-reward-preview" content="' + Object.values(gameRewardValues()).join(',') + '">';
}
