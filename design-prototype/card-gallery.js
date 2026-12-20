import { command } from "./editor/stream";
import { requestError } from "./telemetry";

export function createCardGallery({ h, state, useDemo, Btn, Download, Loader, ErrorText, saveMedia, adminPreview }) {
  return function Gallery({ embedded = false, heading = "Мои открытки", allowHidden = !embedded, actionFile, onHidden }) {
    const { s, patch, visit, after, notify } = useDemo();
    const [focus, select] = state(null), [busy, setBusy] = state(false), [confirm, ask] = state(false), [hiddenView, showHidden] = state(false);
    const admin = adminPreview || s.user?.admin;
    const id = focus?.match(/^\/local\/media\/(\d+)$/)?.[1];
    const hidden = allowHidden && hiddenView;
    const files = hidden ? s.hiddenCards : s.cards;
    const times = hidden ? s.hiddenCardTimes : s.cardTimes;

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

    async function setHidden(value, file = focus) {
      setBusy(true);
      try {
        const fileId = file?.match(/^\/local\/media\/(\d+)$/)?.[1];
        if (fileId) {
          const response = await command("/local/card-hide", { id: Number(fileId), hidden: value }, AbortSignal.timeout(10000));
          if (!response.ok) {
            const error = await response.json().catch(() => null);
            throw requestError(error?.error || "Не удалось изменить видимость открытки. Попробуй ещё раз.", response);
          }
        }
        patch(old => {
          const from = value ? old.cards : old.hiddenCards, fromTimes = value ? old.cardTimes : old.hiddenCardTimes;
          const to = value ? old.hiddenCards : old.cards, toTimes = value ? old.hiddenCardTimes : old.cardTimes;
          if (!from.includes(file)) return {};
          const filtered = from.filter(item => item !== file), filteredTimes = fromTimes.filter((_, i) => from[i] !== file);
          const moved = [file, ...to], movedTimes = [fromTimes[from.indexOf(file)], ...toTimes];
          return { cards: value ? filtered : moved, cardTimes: value ? filteredTimes : movedTimes,
            hiddenCards: value ? moved : filtered, hiddenCardTimes: value ? movedTimes : filteredTimes,
            ...(old.cardPreview === file ? { cardPreview: null, cardTiming: null } : {}) };
        });
        select(null);
        onHidden?.();
        notify(value ? "Открытка скрыта" : "Открытка восстановлена");
      } catch (error) { notify(error.message); }
      finally { setBusy(false); }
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
          hiddenCards: old.hiddenCards.filter(file => file !== focus),
          hiddenCardTimes: old.hiddenCardTimes.filter((_, i) => old.hiddenCards[i] !== focus),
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

    if (actionFile) return h(Btn, { soft: true, disabled: busy, onClick: () => setHidden(true, actionFile) }, "Скрыть открытку");

    if (focus && files.includes(focus)) {
      return h("div", { className: "stack" },
        h("img", { className: "postcard", src: focus, alt: "Твоя открытка" }),
        h(Btn, { disabled: busy, onClick: () => download(focus, "Открытка.jpg") }, h(Download), "Сохранить"),
        confirm
          ? h("div", { className: "box stack" },
            h("p", null, "Удалить открытку с сервера?"),
            h("div", { className: "row" },
              h(Btn, { disabled: busy, onClick: remove }, busy ? "Удаляем…" : "Удалить"),
              h(Btn, { soft: true, disabled: busy, onClick: () => ask(false) }, "Отменить")))
          : admin && id && h(Btn, { soft: true, disabled: busy, onClick: () => ask(true) }, "Удалить открытку"),
        !confirm && h(Btn, { soft: true, disabled: busy, onClick: () => setHidden(!hidden) }, hidden ? "Восстановить открытку" : "Скрыть открытку"),
        h(Btn, { soft: true, disabled: busy, onClick: () => { select(null); ask(false); } }, "К открыткам"));
    }

    return h("div", { className: "stack" },
      heading && files.length > 0 && h("h4", null, (hidden ? "Скрытые открытки" : heading) + " · " + files.length),
      files.length > 0 && h("div", { className: "thumbs" }, files.map((file, i) =>
        h("div", { key: file },
          h("button", { "aria-label": "Посмотреть открытку " + (i + 1), onClick: () => select(file) },
            h("img", { alt: "", loading: "lazy", src: file })),
          h("small", null, times[i] + " МСК"),
          h("button", { className: "link", disabled: busy, onClick: () => download(file, "Открытка-" + (i + 1) + ".jpg") }, "Скачать"),
          h("button", { className: "link", disabled: busy, "aria-label": (hidden ? "Восстановить открытку " : "Скрыть открытку ") + (i + 1), onClick: () => setHidden(!hidden, file) }, hidden ? "Восстановить" : "Скрыть")))),
      allowHidden && (s.hiddenCards.length > 0 || hidden) && h(Btn, { soft: true, onClick: () => { select(null); ask(false); showHidden(!hidden); } }, hidden ? "К открыткам" : "Скрытые открытки · " + s.hiddenCards.length),
      !embedded && (s.job && s.job !== "Ошибка"
        ? h(Loader, { text: s.job })
        : [
          s.job === "Ошибка" ? h(ErrorText, { key: "error", text: s.jobMessage })
            : !files.length && h("p", { key: "empty" }, hidden ? "Скрытых открыток нет." : "Здесь появятся готовые открытки."),
          !after && h(Btn, { key: "door", onClick: () => visit(6) }, "Открыть окошко №6"),
        ]));
  };
}
