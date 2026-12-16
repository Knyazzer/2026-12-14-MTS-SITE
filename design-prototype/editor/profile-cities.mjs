import russianCities from "russia-cities-data/russia-cities.json" with { type: "json" };

// City indices are stored in participant profiles. Append new entries after the existing list.
export const profileCities = [
  ...russianCities.toSorted((a, b) => b.population - a.population),
  { name: "Минск", region: { fullname: "Республика Беларусь", district: "" } },
];

export const cityLabel = (label) => label.replaceAll("ё", "е").replaceAll("Ё", "Е");
