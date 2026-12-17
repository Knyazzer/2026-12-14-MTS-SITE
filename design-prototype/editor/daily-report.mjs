export const dailyColumns = [
  ["visit", "Посещения"],
  ["login", "Входы"],
  ["opened", "Окошки открыты"],
  ["quiz", "1. Тест"],
  ["tracks", "2. Треки"],
  ["forecast", "3. Предсказания"],
  ["stories", "4. Истории"],
  ["storyLike", "Поставили лайки"],
  ["jingle", "5. Джинглы"],
  ["cards", "6. Открытки"],
  ["map", "7. Голоса на карте"],
  ["answer8", "8. Ответы"],
  ["answer9", "9. Ответы"],
  ["answer10", "10. Ответы"],
  ["answer11", "11. Ответы"],
  ["final", "12. Открыли финал"],
  ["forecastSave", "Запросы скачивания прогноза"],
  ["jingleSave", "Запросы скачивания джингла"],
  ["traditions", "Традиции"],
  ["chat", "Чат"],
];

export const moscowDay = (now = new Date()) =>
  new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Moscow", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
