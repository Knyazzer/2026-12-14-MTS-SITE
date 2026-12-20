import { command } from "./editor/stream";
import { requestError } from "./telemetry";

export function createCardGallery({ h, state, useDemo, Btn, Download, Loader, ErrorText, saveMedia, adminPreview }) {
  return function Gallery({ embedded = false, heading = "Мои открытки" }) {
    const { s, patch, visit, after, notify } = useDemo();
    const [focus, select] = state(null), [busy, setBusy] = state(false), [confirm, ask] = state(false);
    const admin = adminPreview || s.user?.admin;
    const id = admin && focus?.match(/^\/local\/media\/(\d+)$/)?.[1];

    async function download(file, name) {
      setBusy(true);
      try {
        await saveMedia(file, name);
      } catch (error) {
        notify(error.message);
      } finally {
        setBusy(false);
      }
    }

    async function remove() {
      setBusy(true);
      try {
        const response = await command("/local/card-delete", { id: Number(id) }, AbortSignal.timeout(10000));
        if (!response.ok) {
          const error = await response.json().catch(() => null);
          throw requestError(error?.error || "Не удалось удалить открытку. Попробуй ещё раз.", response);
        }
        patch((old) => ({
          cards: old.cards.filter(file => file !== focus),
          cardTimes: old.cardTimes.filter((_, i) => old.cards[i] !== focus),
          ...(old.cardPreview === focus ? { cardPreview: null, cardTiming: null } : {}),
        }));
        select(null);
        ask(false);
        notify("Открытка удалена");
      } catch (error) {
        notify(error.message);
      } finally {
        setBusy(false);
      }
    }

    if (focus && s.cards.includes(focus)) {
      return h("div", { className: "stack" },
        h("img", { className: "postcard", src: focus, alt: "Твоя открытка" }),
        h(Btn, { disabled: busy, onClick: () => download(focus, "Открытка.jpg") }, h(Download), "Сохранить"),
        confirm
          ? h("div", { className: "box stack" },
            h("p", null, "Удалить открытку с сервера?"),
            h("div", { className: "row" },
              h(Btn, { disabled: busy, onClick: remove }, busy ? "Удаляем…" : "Удалить"),
              h(Btn, { soft: true, disabled: busy, onClick: () => ask(false) }, "Отменить")))
          : id && h(Btn, { soft: true, disabled: busy, onClick: () => ask(true) }, "Удалить открытку"),
        h(Btn, { soft: true, disabled: busy, onClick: () => { select(null); ask(false); } }, "К открыткам"));
    }

    return h("div", { className: "stack" },
      heading && s.cards.length > 0 && h("h4", null, heading + " · " + s.cards.length + (admin ? "" : " из 5")),
      s.cards.length > 0 && h("div", { className: "thumbs" }, s.cards.map((file, i) =>
        h("div", { key: file },
          h("button", { "aria-label": "Посмотреть открытку " + (i + 1), onClick: () => select(file) },
            h("img", { alt: "", loading: "lazy", src: file })),
          h("small", null, s.cardTimes[i] + " МСК"),
          h("button", { className: "link", disabled: busy, onClick: () => download(file, "Открытка-" + (i + 1) + ".jpg") }, "Скачать")))),
      !embedded && (s.job && s.job !== "Ошибка"
        ? h(Loader, { text: s.job })
        : [
          s.job === "Ошибка" ? h(ErrorText, { key: "error", text: s.jobMessage })
            : !s.cards.length && h("p", { key: "empty" }, "Здесь появятся готовые открытки."),
          !after && h(Btn, { key: "door", onClick: () => visit(6) }, "Открыть окошко №6"),
        ]));
  };
}
