import russianCities from "russia-cities-data/russia-cities.json" with { type: "json" };

// City indices are stored in participant profiles. Append new entries after the existing list.
export const profileCities = [
  ...russianCities.toSorted((a, b) => b.population - a.population),
  { name: "Минск", region: { fullname: "Республика Беларусь", district: "" } },
];

export function profileCityAt(index, foreignCities) {
  if (!Number.isSafeInteger(index) || index < 0) return undefined;
  if (index < profileCities.length) return profileCities[index];
  const foreign = foreignCities?.[index - profileCities.length];
  return foreign && { name: foreign[0], region: { fullname: foreign[1] } };
}
