const rewards = [
  ["starsWon", "90"],
  ["confettiWon", "67"],
  ["warmWon", "30"],
  ["globeWon", "33"],
  ["pairsWon", "53"],
];

export function earnedPhoneGroups(progress) {
  return rewards.map(([flag, digits]) => progress[flag] ? digits : "••");
}

export function allPhoneGroupsEarned(progress) {
  return rewards.every(([flag]) => progress[flag] === true);
}

export function rewardNumber(h, progress, className = "starGameNumber") {
  const groups = earnedPhoneGroups(progress);
  const label = "+7 " + groups.map(group => group === "••" ? "две цифры закрыты" : group.split("").join(" ")).join(", ");
  return h("div", { className, "aria-label": label },
    h("strong", null, "+7"),
    ...groups.map((group, index) => h(group === "••" ? "span" : "b", { key: index }, group)));
}
