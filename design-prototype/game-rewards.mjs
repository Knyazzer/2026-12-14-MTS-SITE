export const gameRewardFlags = ["starsWon", "confettiWon", "warmWon", "globeWon", "pairsWon"];

export function previewPhoneGroups() {
  const values = document.querySelector('meta[name="radio-reward-preview"]')?.content.split(',') || [];
  return Object.fromEntries(gameRewardFlags.map((flag, index) => [flag, values[index]]));
}

export function earnedPhoneGroups(progress) {
  return gameRewardFlags.map(flag => {
    const digits = progress.phoneGroups?.[flag];
    return progress[flag] && /^\d{2}$/.test(digits) ? digits : "••";
  });
}

export function allPhoneGroupsEarned(progress) {
  return earnedPhoneGroups(progress).every(group => group !== "••");
}

export function rewardNumber(h, progress, className = "starGameNumber") {
  const groups = earnedPhoneGroups(progress);
  const label = "+7 " + groups.map(group => group === "••" ? "две цифры закрыты" : group.split("").join(" ")).join(", ");
  return h("div", { className, "aria-label": label },
    h("strong", null, "+7"),
    ...groups.map((group, index) => h(group === "••" ? "span" : "b", { key: index }, group)));
}
