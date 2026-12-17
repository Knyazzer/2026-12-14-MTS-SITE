export const storyMinLength = 20;
export const storyMaxLength = 500;

const obscenity =
  /^(?:на|по|про|вы|за|до|от|об|о|под|пере|раз|у|при|из|с|не)?(?:ху[йеяюи]|пизд|пизж|еб(?:ат|ал|ан|аш|ну|уч|ыр|ет|ут|ис|ок|лан)|бля(?:д|т|ха|$))|^долбо[е]б|^(?:сук[аиуеой]|сучк[аиуеой])$|^(?:fuck\p{L}*|shit(?:ty|ting)?|bitch(?:es)?|motherfuck\p{L}*)$/u;
const maskedObscenity = /^(?:х[*•]+[йяюеи]|п[*•]+зд\p{L}*|бл[*•]+[тд]\p{L}*|[её][*•]+б\p{L}*)$/u;
const lookalikes = { a: "а", b: "в", c: "с", e: "е", h: "н", k: "к", m: "м", o: "о", p: "р", t: "т", x: "х", y: "у" };

export function storyProfanityError(text) {
  const words = text.normalize("NFKC").toLowerCase().replace(/ё/g, "е")
    .replace(/[\u200b-\u200d\ufeff]/g, "").match(/[\p{L}*•]+/gu) || [];
  const blocked = words.some((word) => {
    const normalized = /\p{Script=Cyrillic}/u.test(word)
      ? word.replace(/[abcehkmoptxy]/g, (char) => lookalikes[char])
      : word;
    return obscenity.test(normalized) || maskedObscenity.test(normalized);
  });
  return blocked ? "Текст содержит недопустимые слова. Убери их, чтобы отправить историю." : "";
}

export function storyTextError(text) {
  const profanity = storyProfanityError(text);
  if (profanity) return profanity;
  const length = text.trim().length;
  if (length < storyMinLength) return "В истории должно быть не меньше 20 знаков.";
  if (text.length > storyMaxLength) return "В истории должно быть не больше 500 знаков.";
  return "";
}
