import { regions } from "./shared.mjs";
const playlist = [
  "ABBA — Happy New Year",
  "Wham! — Last Christmas",
  "Мумий Тролль — С Новым Годом, крошка!",
  "Моя Мишель — Зима в сердце",
  "Дискотека Авария — Новогодняя",
  "Frank Sinatra — Let It Snow",
  "Кино — Звезда по имени Солнце",
  "Звери — Районы-кварталы",
  "Queen — A Kind of Magic",
  "Мари Краймбрери — Океан",
  "Coldplay — Adventure of a Lifetime",
  "Антоха МС — Ритм сердца",
];
const cities = [
  "Владивосток",
  "Санкт-Петербург",
  "Казань",
  "Новосибирск",
  "Екатеринбург",
  "Тула",
  "Сочи",
  "Москва",
];
const people = [
  "Алиса Белова",
  "Тимур Орлов",
  "Анна Смирнова",
  "Полина Зимина",
  "Илья Миронов",
  "Андрей Снегирев",
  "Кира Светлова",
  "Дина Лебедева",
];
export function examples(insert) {
  let index = 0;
  function add(kind, text, fields = {}, status = "pending", city = index % 8) {
    index++;
    insert({
      kind,
      author: "demo-" + index,
      email: "demo" + index + "@example.org",
      name: people[index % 8],
      city: cities[city],
      text,
      status,
      sample: 1,
      created: Date.now() - index * 81000,
      ...fields,
    });
  }
  for (let r = 0; r < 8; r++) {
    for (let n = 0; n < 12; n++) {
      for (let j = 0; j < Math.max(1, 10 - n); j++) {
        add(
          "tracks",
          playlist[(n + 3 * r) % 12],
          { region: regions[r] },
          j === 0 && n < 2 ? "pending" : "approved",
          r,
        );
      }
    }
  }
  add("tracks", "Новогодний плейлист", { region: regions[7] }, "rejected", 7);
  add("air", "Расскажу, как вся смена встречала Новый год на работе.", {
    category: "История года",
    phone: "+7 000 000-00-00",
    team: "Контактный центр",
  });
  add(
    "air",
    "Хочу поздравить нашу команду в Казани.",
    { category: "Поздравление", team: "Розничная сеть" },
    "approved",
    2,
  );
  add("greetings", "Спасибо за этот год и с наступающим!", {
    to: "Коллегам из студии",
    consent: true,
    fixture: "audio",
  });
  add("greetings", "Привет ночной смене!", { to: "Нашей команде", consent: true });
  add("stories", "В этом году я впервые пробежала полумарафон. На финише встречала вся команда.", {
    category: "Личное достижение",
    ready: true,
    consent: true,
    phone: "+7 000 000-00-00",
  });
  add("stories", "Вместе открыли офис и сделали первый проект за месяц.", {
    category: "Победа команды",
    interesting: true,
  });
  add(
    "stories",
    "На зимнем выезде познакомились коллеги из восьми городов.",
    { category: "Другое", selected: true, consent: true },
    "approved",
  );
  add("traditions", "Каждый декабрь делаем новую игрушку из бумаги и пишем на ней желание.");
  add("cards", "Встречай 2027 ярко!", { fixture: "card" });
  for (let round = 8; round <= 11; round++)
    add("answers", ["Снег", "Дружба", "Кино", "Салют"][round - 8], { round });
  add("chat", "Привет из Владивостока! Уже ждем эфир.", {}, "approved");
  add("chat", "У нас сегодня первый снег!", {}, "approved");
}
