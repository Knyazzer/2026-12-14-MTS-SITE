export const starCount = 10;
export const sequenceLength = 5;

export function newStarSequence(randomIndex = (size) => Math.floor(Math.random() * size)) {
  const stars = Array.from({ length: starCount }, (_, index) => index);
  return Array.from({ length: sequenceLength }, () => stars.splice(randomIndex(stars.length), 1)[0]);
}
