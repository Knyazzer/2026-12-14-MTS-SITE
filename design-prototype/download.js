import { requestError, startInteraction } from "./telemetry.js";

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
  const trace = startInteraction(url.startsWith("/admin/") ? "editor_media_download" : "card_download");
  let file;
  try {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(20000), mode: "same-origin", redirect: "error",
      headers: trace.id ? { "X-Interaction-ID": trace.id } : undefined,
    });
    if (response.status === 401) throw requestError("Сеанс закончился. Войдите снова и повторите скачивание.", response);
    if (response.status === 404) throw requestError("Файл недоступен. Обновите список материалов.", response);
    if (!response.ok) throw requestError("Не удалось скачать файл. Попробуйте ещё раз.", response);
    file = await response.blob();
    if (!file.size || !/^(?:image|audio)\//.test(file.type)) throw requestError("Сервер вернул неподдерживаемый файл.", response);
  } catch (error) {
    trace.finish("failed");
    if (error.name === "TimeoutError") throw Error("Файл не успел загрузиться. Попробуйте ещё раз.");
    if (error instanceof TypeError) throw Error("Не удалось получить файл. Проверьте соединение и повторите.");
    throw error;
  }
  let objectUrl;
  try {
    objectUrl = URL.createObjectURL(file);
    save(objectUrl, name);
    trace.finish();
  } catch (error) {
    trace.finish("failed");
    throw error;
  } finally {
    if (objectUrl) setTimeout(() => URL.revokeObjectURL(objectUrl), 30000);
  }
}
