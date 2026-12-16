export function save(url, name) {
  const link = document.createElement("a");
  link.download = name;
  link.href = url;
  link.hidden = true;
  document.body.append(link);
  try {
    link.click();
  } finally {
    link.remove();
  }
}

export async function saveMedia(url, name) {
  if (!url.startsWith("/")) return save(url, name);
  let file;
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(20000), mode: "same-origin", redirect: "error" });
    if (response.status === 401) throw Error("Сеанс закончился. Войдите снова и повторите скачивание.");
    if (response.status === 404) throw Error("Файл недоступен. Обновите список материалов.");
    if (!response.ok) throw Error("Не удалось скачать файл. Попробуйте ещё раз.");
    file = await response.blob();
    if (!file.size || !/^(?:image|audio)\//.test(file.type)) throw Error("Сервер вернул неподдерживаемый файл.");
  } catch (error) {
    if (error.name === "TimeoutError") throw Error("Файл не успел загрузиться. Попробуйте ещё раз.");
    if (error instanceof TypeError) throw Error("Не удалось получить файл. Проверьте соединение и повторите.");
    throw error;
  }
  const objectUrl = URL.createObjectURL(file);
  try {
    save(objectUrl, name);
  } finally {
    setTimeout(() => URL.revokeObjectURL(objectUrl), 30000);
  }
}
