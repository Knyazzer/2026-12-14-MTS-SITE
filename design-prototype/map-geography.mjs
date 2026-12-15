import coastalMarkers from "./map-city-markers.json" with { type: "json" };

const districts = {
  Дальневосточный: 0,
  "Северо-Западный": 1,
  Приволжский: 2,
  Сибирский: 3,
  Уральский: 4,
  Центральный: 5,
  Южный: 6,
  "Северо-Кавказский": 6,
};

const excludedMapSubjects = new Set([
  "Республика Крым",
  "Севастополь",
  "Донецкая Народная Республика",
  "Луганская Народная Республика",
  "Запорожская область",
  "Херсонская область",
]);

export function regionOf(city) {
  if (!city || city[0] === "Минск") return null;
  if (city[1] === "Москва" || city[1] === "Московская область") return 7;
  return districts[city[2]] ?? null;
}

export function mapRegionOf(city) {
  return excludedMapSubjects.has(city?.[1]) ? null : regionOf(city);
}

export function cityPoint([name, subject, , lat, lon]) {
  // Keep markers on land where the coastline is simplified at map scale.
  const coastalPoint = coastalMarkers[name + "|" + subject];
  if (coastalPoint) return coastalPoint;

  const rho = 2 * 6371007 * Math.sin(((90 - lat) * Math.PI) / 360);
  const angle = ((lon - 90) * Math.PI) / 180;
  return [
    ((rho * Math.sin(angle) + 3908619.12528) * 0.0013385955 + 1184.75) / 10,
    ((rho * Math.cos(angle) + 474572.303972) * 0.0013385955 + 389.82) / 10,
  ];
}
