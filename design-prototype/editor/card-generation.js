import { command } from "./stream";
import { requestError, startInteraction } from "../telemetry";
import { prepareCardPhoto } from "../card-photo";
export { createCardExamples } from "../card-examples";
export { renderPhotoCard } from "../postcard.js";
export { createCardGallery } from "../card-gallery";

const path = "/local/card-generation";
const pending = (job) => job.state === "queued" || job.state === "processing";
const failure = {
  expired: "Срок хранения фото истёк. Загрузи фото ещё раз.",
  provider_busy: "Сервис обработки занят. Попробуй чуть позже.",
  provider_timeout: "Обработка заняла слишком много времени. Проверь статус чуть позже.",
  provider_rejected: "Не удалось обработать это фото. Попробуй другой снимок.",
  account_required: "Сервис обработки фото ещё не подключён.",
  insufficient_funds: "Лимит сервиса обработки закончился.",
  unsafe_image: "Сервис не смог обработать это фото. Выбери другой снимок.",
  invalid_result: "Не удалось получить готовое фото. Попробуй другой снимок.",
  mask_mismatch: "Не удалось аккуратно заменить одежду. Попробуй другой снимок.",
  quality_rejected: "После обработки остались заметные дефекты. Попробуй другой снимок.",
  quality_check_unavailable: "Проверка качества открытки временно недоступна.",
};

function deadline(signal) {
  const timeout = AbortSignal.timeout(15000);
  return signal ? AbortSignal.any([timeout, signal]) : timeout;
}

async function response(url, signal, data, interactionId) {
  let result;
  try {
    result = data ? await command(url, data, deadline(signal), interactionId) : await fetch(url, { signal: deadline(signal) });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw Object.assign(Error("Нет связи с сайтом. Проверь соединение и попробуй ещё раз."), { temporary: true });
  }
  if (!result.ok) {
    const body = await result.json().catch(() => null);
    const seconds = Number(result.headers.get("Retry-After")) || 3;
    throw Object.assign(requestError(body?.error || "Обработка фото временно недоступна.", result), {
      status: result.status,
      temporary: result.status >= 500,
      busy: result.status === 503 && body?.code === "ADMISSION_BUSY",
      retryMs: 1000 * Math.min(15, Math.max(1, seconds)),
    });
  }
  return result;
}

export async function cardAccess(signal) {
  const state = await response(path, signal).then((result) => result.json());
  if (state.cards) state.gallery = {
    cards: state.cards.map(({ id }) => "/local/media/" + id),
    cardTimes: state.cards.map(({ created }) => new Date(created).toLocaleTimeString("ru-RU", {
      timeZone: "Europe/Moscow", hour: "2-digit", minute: "2-digit",
    })),
  };
  return state;
}

export const saveAdminCard = (data, signal, interactionId) =>
  response("/local/entry", signal, { kind: "cards", ...data }, interactionId).then(result => result.json());

async function submitCardPhoto(prepared, bg, tx, signal, interactionId, update) {
  const data = {
    ...prepared, bg, tx, requestId: crypto.randomUUID(), consent: true, retry: true,
  };
  for (let attempts = 0; ; attempts++) {
    try {
      const result = await response(path, signal, data, interactionId);
      return result.json();
    } catch (error) {
      if (!error.busy || attempts >= 4) throw error;
      update("Сервис занят. Повторяем постановку в очередь…");
      await new Promise(resolve => setTimeout(resolve, error.retryMs + Math.random() * 3000));
      signal.throwIfAborted();
    }
  }
}

async function waitForCardPhoto(job, update, signal) {
  let failures = 0;
  while (pending(job)) {
    update(job);
    await new Promise((resolve) => setTimeout(resolve, job.state === "queued" ? 5000 : 2500));
    signal.throwIfAborted();
    try {
      job = await response(path + "?job=" + encodeURIComponent(job.id), signal).then((result) => result.json());
      failures = 0;
    } catch (error) {
      if (!error.temporary || ++failures >= 3) throw error;
    }
  }
  if (job.state !== "ready") throw Error((failure[job.reason] || "Не удалось обработать фото.") + " Номер задачи " + job.id);
  return job;
}

function duration(ms) {
  if (ms === null) return "—";
  if (ms < 1000) return "менее секунды";
  const seconds = Math.round(ms / 1000);
  return seconds < 60 ? seconds + " с" : Math.floor(seconds / 60) + " мин " + (seconds % 60) + " с";
}

export async function generateCardPhoto({ url, bg, tx, signal, interactionId, resume, update }) {
  let job = resume;
  if (!job) {
    update("Выделяем одежду и фон на фото…");
    const masking = startInteraction("card_mask", interactionId);
    let prepared;
    try {
      prepared = await prepareCardPhoto(url);
      masking.finish();
    } catch (error) {
      masking.finish("failed");
      throw error;
    }
    signal.throwIfAborted();
    update("Отправляем фото в очередь…");
    job = await submitCardPhoto(prepared, bg, tx, signal, interactionId, update);
  }
  job = await waitForCardPhoto(job, (current) => update(current.state === "queued"
    ? "Место в очереди: " + current.position : "Меняем одежду на фото…"), signal);
  const timing = "В очереди " + duration(job.waitMs) + " · Обработка " + duration(job.generationMs);
  if (job.cardId) return { job, timing };
  update("Собираем открытку…");
  const query = "?job=" + encodeURIComponent(job.id);
  try {
    const image = await response(path + "/image" + query, signal).then(result => result.blob());
    return { job, image, timing };
  } catch (error) {
    if (error.status !== 404) throw error;
    const current = await response(path + query, signal).then(result => result.json());
    if (current.cardId) return { job: current, timing };
    throw error;
  }
}
