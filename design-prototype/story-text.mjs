export const storyMinLength = 20;
export const storyMaxLength = 500;

const obscenity =
  /^(?:на|по|про|вы|за|до|от|об|о|под|пере|раз|у|при|из|с|не)?(?:ху[йеяюи]|пизд|пизж|еб(?:ат|ал|ан|аш|ну|уч|ыр|ет|ут|ис|ок|лан)|бля(?:д|т|ха|$))|^долбо[е]б|^(?:сук[аиуеой]|сучк[аиуеой])$|^(?:fuck\p{L}*|shit(?:ty|ting)?|bitch(?:es)?|motherfuck\p{L}*)$/u;
const maskedObscenity = /^(?:х[*•]+[йяюеи]\p{L}*|п[*•]+(?:зд|ц)\p{L}*|пиз[*•]+ец\p{L}*|бл[*•]+[тд]\p{L}*|[её][*•]+б\p{L}*)$/u;
const transliteratedObscenity = /^(?:n[ae]|po|za|ot|vy)?(?:huy|hui|khuy|khui|pizd|pizdec|ebat|yebat|blyat|bljad)\p{L}*$/u;
const lookalikes = { a: "а", b: "в", c: "с", e: "е", h: "н", k: "к", m: "м", o: "о", p: "р", t: "т", x: "х", y: "у", 0: "о", 1: "и", 3: "з", 6: "б" };

function hasProfanity(text) {
  const normalizedText = text.normalize("NFKC").toLowerCase().replace(/ё/g, "е")
    .replace(/[\u00ad\u200b-\u200d\u2060\ufeff]/g, "");
  const joined = normalizedText.replace(/(?<![\p{L}\d])(?:\p{L}[\s.,_·-]+){2,}\p{L}(?![\p{L}\d])/gu,
      (letters) => letters.replace(/[^\p{L}]/gu, ""))
    .replace(/(?<=\p{L})[._·-]+(?=\p{L})/gu, "");
  const words = [
    ...(normalizedText.match(/[\p{L}*•]+/gu) || []),
    ...(joined.match(/[\p{L}\d*•@]+/gu) || []),
  ];
  return words.some((word) => {
    const normalized = /\p{Script=Cyrillic}/u.test(word)
      ? word.replace(/[abcehkmoptxy0136]/g, (char) => lookalikes[char]).replace(/@/g, "*")
      : word;
    return obscenity.test(normalized) || maskedObscenity.test(normalized) || transliteratedObscenity.test(word);
  });
}

export function storyProfanityError(text) {
  return hasProfanity(text) ? "Текст содержит недопустимые слова. Убери их, чтобы отправить историю." : "";
}

export function chatProfanityError(text) {
  return hasProfanity(text) ? "Сообщение содержит недопустимые слова. Убери их, чтобы отправить сообщение" : "";
}

export function storyTextError(text) {
  const profanity = storyProfanityError(text);
  if (profanity) return profanity;
  const length = text.trim().length;
  if (length < storyMinLength) return "В истории должно быть не меньше 20 знаков.";
  if (text.length > storyMaxLength) return "В истории должно быть не больше 500 знаков.";
  return "";
}
