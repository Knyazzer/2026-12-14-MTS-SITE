import { rewardNumber, allPhoneGroupsEarned } from "./game-rewards.mjs";
import { newStarSequence, sequenceLength } from "./editor/star-game.mjs";
import { newPairDeck, pairCount } from "./editor/pairs-game.mjs";

const starPositions = [[115, 93, -10], [161, 157, 9], [274, 162, -5], [386, 134, 10],
  [464, 95, 9], [381, 54, -8], [122, 241, -12], [214, 278, 7], [348, 252, -10], [478, 201, 11]];
const activityStyles = new Map();
function loadActivityStyles(url) {
  if (!url) return Promise.resolve();
  if (!activityStyles.has(url)) activityStyles.set(url, new Promise((resolve, reject) => {
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = url;
    link.onload = resolve;
    link.onerror = () => { link.remove(); activityStyles.delete(url); reject(Error("Не удалось загрузить игру")); };
    document.head.append(link);
  }));
  return activityStyles.get(url);
}
const starCopy = {
  ready: ["Как играть", "Запомни, в каком порядке загораются звёзды, и повтори их последовательность. Пройди звёздный маршрут и получи заветную цифру!"],
  showing: ["Запоминай порядок", "Следи за звёздами на гирлянде"],
  playing: ["Теперь твой ход", "Нажми на звёзды в том же порядке"],
  failed: ["Не та звезда", "Посмотри ещё раз и повтори сначала"],
  checking: ["Проверяем результат", "Подожди немного"],
  saveError: ["Не удалось сохранить результат", "Попробуй ещё раз"],
  won: ["Всё верно!", "Все пять звёзд зажглись в нужном порядке"],
  reward: ["Две цифры открыты!", "Собери весь номер в других окошках"],
};

export function createStars({ h, state, ref, effect, Btn, ErrorText, Loader, RefreshCw, range }) {
  return function StarGame({ demo, linked, accountLogin, assets, login }) {
    const { s, portal, complete, home, closed } = demo;
    const starAsset = (name) => assets["img/stars/" + name];
    const [stage, setStage] = state(s.starsWon ? "won" : "ready"),
      [sequence, setSequence] = state([]),
      [flash, setFlash] = state(-1),
      [shown, setShown] = state(0),
      [selected, setSelected] = state([]),
      [mistake, setMistake] = state(-1),
      [busy, setBusy] = state(false),
      [error, setError] = state(""),
      [styled, setStyled] = state(!assets["games.css"]);
    const active = ref(true), input = ref([]), requestBusy = ref(false);
    effect(() => {
      active.current = true;
      loadActivityStyles(assets["games.css"]).then(() => { if (active.current) setStyled(true); })
        .catch(e => { if (active.current) setError(e.message); });
      for (const name of ["star-hot.svg", "star-on.svg", "star-wrong.svg"]) {
        const image = new Image();
        image.src = starAsset(name);
      }
      return () => { active.current = false; };
    }, []);
    effect(() => {
      if (s.starsWon && stage === "ready") setStage("won");
    }, [s.starsWon, stage]);
    effect(() => {
      if (stage !== "showing") return;
      const timers = [];
      sequence.forEach((star, index) => {
        timers.push(setTimeout(() => { setFlash(star); setShown(index + 1); }, 520 + index * 1150));
        timers.push(setTimeout(() => setFlash(-1), 1360 + index * 1150));
      });
      timers.push(setTimeout(() => setStage("playing"), 520 + sequence.length * 1150));
      return () => timers.forEach(clearTimeout);
    }, [stage, sequence]);
    async function startGame() {
      if (requestBusy.current) return;
      requestBusy.current = true;
      setBusy(true);
      setError("");
      try {
        const replay = stage === "playing" || stage === "failed";
        const result = linked && !s.starsWon ? await portal.gameEvent("starsStart")
          : { sequence: replay && sequence.length ? sequence : newStarSequence() };
        if (!active.current) return;
        if (result.won) {
          complete(8, { starsWon: true }, result.digits);
          setStage("reward");
          return;
        }
        if (result.sequence?.length !== sequenceLength) throw Error("Не удалось начать игру. Попробуй ещё раз");
        input.current = [];
        setSelected([]);
        setMistake(-1);
        setFlash(-1);
        setShown(0);
        setSequence(result.sequence);
        setStage("showing");
      } catch (e) {
        if (active.current) setError(e.message);
      } finally {
        requestBusy.current = false;
        if (active.current) setBusy(false);
      }
    }
    async function saveWin(answer) {
      if (requestBusy.current) return;
      requestBusy.current = true;
      setError("");
      setStage("checking");
      let digits;
      try {
        if (linked && !s.starsWon) {
          const result = await portal.gameEvent("starsWin", { value: JSON.stringify(answer) });
          if (!result.won) throw Error("Результат не подтверждён");
          digits = result.digits;
        }
        if (!active.current) return;
        complete(8, { starsWon: true }, digits);
        setStage("reward");
      } catch (e) {
        if (active.current) { setError(e.message); setStage("saveError"); }
      } finally {
        requestBusy.current = false;
      }
    }
    function chooseStar(index) {
      if (stage !== "playing" || input.current.length >= sequenceLength || mistake >= 0) return;
      if (index !== sequence[input.current.length]) {
        setMistake(index);
        setStage("failed");
        return;
      }
      const next = [...input.current, index];
      input.current = next;
      setSelected(next);
      if (next.length === sequenceLength) saveWin(next);
    }
    if (accountLogin && !s.user.verified) return <Btn onClick={login}>Войти и сыграть</Btn>;
    if (!styled) return error ? <ErrorText text={error} /> : <Loader text="Загружаем игру…" />;
    if (closed(8) && !s.starsWon && stage !== "checking") return (
      <div className="stack"><h3>Игра завершена</h3><Btn onClick={home}>Вернуться к календарю</Btn></div>
    );
    const victory = stage === "won" || stage === "reward";
    const progress = victory ? sequenceLength : stage === "showing" ? shown : selected.length;
    const [heading, description] = starCopy[stage];
    return (
      <div className="stack starGame">
        <div className="starGameStatus">
          <div aria-live="polite">
            <h3 className={stage === "failed" ? "starGameError" : ""}>{heading}</h3>
            <p>{description}</p>
          </div>
          <div className="starGameProgress" aria-label={`Прогресс: ${progress} из ${sequenceLength}`}>
            <div className="starGameSegments" aria-hidden="true">
              {range(sequenceLength).map((n) => <i key={n} className={n <= progress ? stage === "showing" ? "shown" : "filled" : stage === "failed" && n === progress + 1 ? "wrong" : ""} />)}
            </div>
            <b>{progress} / {sequenceLength}</b>
          </div>
        </div>
        <div className={"starGameBoard" + (stage === "reward" ? " starGameReward" : "")} role="group" aria-label="Гирлянда из десяти звёзд">
          <div className="starGameField">
            <img className="starGameCable" src={starAsset("cable-back.svg")} alt="" draggable="false" />
            <img className="starGameCenter" src={starAsset("knitted-star.webp")} alt="" draggable="false" />
            <img className="starGameCable" src={starAsset("cable-front.svg")} alt="" draggable="false" />
            {starPositions.map(([x, y, tilt], index) => {
              const hot = index === flash;
              const wrong = index === mistake;
              const lit = !wrong && (victory || hot || selected.includes(index));
              const image = wrong ? "star-wrong.svg" : hot ? "star-hot.svg" : lit ? "star-on.svg" : "star-off.svg";
              return (
                <button type="button" className={`starGameKey${lit ? " lit" : ""}${hot ? " hot" : ""}${wrong ? " wrong" : ""}`}
                  key={index} aria-label={`Звезда ${index + 1}`} disabled={stage !== "playing"}
                  style={{ left: x / 6.02 + "%", top: y / 3.36 + "%", "--tilt": tilt + "deg" }}
                  onClick={() => chooseStar(index)}>
                  <img src={starAsset(image)} alt="" draggable="false" />
                </button>
              );
            })}
          </div>
          {stage === "reward" && (
            <div className="starGameDigits">
              <p>Часть номера телефона</p>
              {rewardNumber(h, s)}
            </div>
          )}
        </div>
        <ErrorText text={error} />
        {stage === "ready" || stage === "failed" ? (
          <Btn disabled={busy} onClick={startGame}>{stage === "failed" && <RefreshCw />}{busy ? "Подожди…" : stage === "ready" ? "Начать игру" : "Попробовать снова"}</Btn>
        ) : stage === "won" ? <Btn onClick={() => setStage("reward")}>Посмотреть цифры</Btn>
          : stage === "reward" ? <div className="row"><Btn onClick={startGame}>Сыграть ещё раз</Btn><Btn soft onClick={home}>К календарю</Btn></div>
          : stage === "saveError" ? <Btn onClick={() => saveWin(input.current)}>Сохранить результат</Btn>
          : stage === "playing" ? <Btn soft disabled={busy} onClick={startGame}><RefreshCw />Показать ещё раз</Btn>
          : <Btn disabled>{stage === "showing" ? "Идёт показ" : "Проверяем результат…"}</Btn>}
      </div>
    );
  };
}

const pairFaces = [
  ["Звезда", "star"], ["Варежка", "mitten"], ["Снежный шар", "globe"],
  ["Хлопушка", "cracker"], ["Козлёнок", "goat"],
];

export function createPairs({ h, state, ref, effect, Btn, ErrorText, Loader, Check, RefreshCw, range, short }) {
  return function PairGame({ demo, linked, accountLogin, assets, login }) {
    const { s, portal, complete } = demo;
    const pairAsset = (image) => assets["img/pairs/" + image + ".webp"];
    const [stage, setStage] = state(s.pairsWon ? "won" : "ready"),
      [deck, setDeck] = state([]),
      [selected, setSelected] = state([]),
      [matches, setMatches] = state([]),
      [message, setMessage] = state(""),
      [error, setError] = state(""),
      [styled, setStyled] = state(!assets["games.css"]);
    const active = ref(true), busy = ref(false);
    const matched = matches.flat();
    effect(() => {
      active.current = true;
      loadActivityStyles(assets["games.css"]).then(() => { if (active.current) setStyled(true); })
        .catch(e => { if (active.current) setError(e.message); });
      for (const [, image] of pairFaces) {
        const picture = new Image();
        picture.src = pairAsset(image);
      }
      return () => { active.current = false; };
    }, []);
    effect(() => {
      if (s.pairsWon && ["ready", "saveError"].includes(stage)) {
        setError("");
        setStage("won");
      }
    }, [s.pairsWon, stage]);
    effect(() => {
      if (stage !== "check" && stage !== "miss") return;
      const timer = setTimeout(() => {
        if (stage === "miss") {
          setSelected([]);
          setStage("play");
          setMessage("Открой две карточки с одинаковыми символами");
          return;
        }
        const [a, b] = selected;
        if (deck[a] !== deck[b]) { setStage("miss"); return; }
        const next = [...matches, [a, b]];
        setMatches(next);
        setSelected([]);
        if (next.length === pairCount) saveResult(next);
        else {
          setStage("play");
          setMessage(next.length === pairCount - 1 ? "Осталась последняя пара" : "Продолжай открывать карточки");
        }
      }, short() ? 60 : stage === "miss" ? 810 : 320);
      return () => clearTimeout(timer);
    }, [stage, selected, matches, deck]);
    async function startGame(first) {
      if (busy.current) return;
      busy.current = true;
      setStage("loading");
      setError("");
      try {
        const result = linked && !s.pairsWon ? await portal.gameEvent("pairsStart") : { deck: newPairDeck() };
        if (!active.current) return;
        if (result.won) {
          complete(12, { pairsWon: true }, result.digits);
          setStage("reward");
          return;
        }
        if (result.deck?.length !== pairCount * 2) throw Error("Не удалось начать игру. Попробуй ещё раз");
        setDeck(result.deck);
        setSelected(Number.isInteger(first) ? [first] : []);
        setMatches([]);
        setMessage("");
        setStage("play");
      } catch (e) {
        if (active.current) { setError(e.message); setStage("ready"); }
      } finally { busy.current = false; }
    }
    async function saveResult(answer) {
      if (busy.current) return;
      busy.current = true;
      setStage("saving");
      setError("");
      let digits;
      try {
        if (linked && !s.pairsWon) {
          const result = await portal.gameEvent("pairsWin", { matches: answer });
          if (!result.won) throw Error("Результат не подтверждён");
          digits = result.digits;
        }
        if (!active.current) return;
        complete(12, { pairsWon: true }, digits);
        setStage("reward");
      } catch (e) {
        if (active.current) { setError(e.message); setStage("saveError"); }
      } finally { busy.current = false; }
    }
    function choose(index) {
      if (stage === "ready") { startGame(index); return; }
      if (stage !== "play" || busy.current || selected.includes(index) || matched.includes(index)) return;
      const next = [...selected, index];
      setSelected(next);
      if (next.length === 2) setStage("check");
      else setMessage("");
    }
    if (accountLogin && !s.user.verified) return <Btn onClick={login}>Войти и сыграть</Btn>;
    if (!styled) return error ? <div className="stack"><ErrorText text={error} /><Btn onClick={() => {
      setError("");
      loadActivityStyles(assets["games.css"]).then(() => setStyled(true)).catch(e => setError(e.message));
    }}>Попробовать снова</Btn></div> : <Loader text="Загружаем игру…" />;
    const reward = stage === "reward";
    const victory = reward || stage === "won";
    const progress = victory ? pairCount : matches.length;
    const copy = {
      ready: ["Как играть", "Открывай по две карточки, чтобы найти 5 пар"],
      loading: ["Перемешиваем карточки", "Подожди немного"],
      check: ["Проверяем пару", "Сравни картинки"],
      miss: ["Разные картинки", "Запомни их места и попробуй ещё раз"],
      saving: ["Все пары найдены!", "Сохраняем результат…"],
      saveError: ["Не удалось сохранить результат", "Попробуй ещё раз"],
      won: ["Все 5 пар найдены!", "Посмотри свои заветные цифры"],
      reward: [allPhoneGroupsEarned(s) ? "Номер собран!" : "Две цифры открыты!", "Все 5 пар на месте"],
      play: selected.length === 1 ? [pairFaces[deck[selected[0]]]?.[0], "Теперь найди такую же картинку"] :
        [message === "Продолжай открывать карточки" || message === "Осталась последняя пара" ? "Есть пара!" : "Найди все пары", message || "Открой первую карточку"],
    };
    const [heading, description] = copy[stage];
    return (
      <div className="stack pairGame">
        <div className="starGameStatus pairGameStatus">
          <div aria-live="polite">
            <h3>{heading}</h3>
            <p>{description}</p>
          </div>
          <div className="starGameProgress" aria-label={`Найдено пар ${progress} из ${pairCount}`}>
            <div className="starGameSegments" aria-hidden="true">
              {range(pairCount).map(n => <i key={n} className={n <= progress ? "filled" : ""} />)}
            </div>
            <b>{progress} / {pairCount}</b>
          </div>
        </div>
        <div className="pairGameBoard">
          {!victory && <div className="pairGameGrid" role="group" aria-label="Карточки">
            {range(pairCount * 2).map(n => {
              const index = n - 1, found = matched.includes(index), open = found || selected.includes(index);
              const face = pairFaces[deck[index]], miss = stage === "miss" && selected.includes(index);
              return (
                <button type="button" className={`pairGameTile${open ? " open" : ""}${found ? " found" : ""}${miss ? " miss" : ""}`}
                  key={index} aria-label={`Карточка ${n}${open && face ? " · " + face[0] + (found ? ", пара найдена" : "") : ", закрыта"}`}
                  disabled={found || !["ready", "play"].includes(stage) || selected.includes(index)} onClick={() => choose(index)}>
                  <span className="pairGameFlip" aria-hidden="true">
                    <span className="pairGameLid" />
                    <span className="pairGameFace">
                      {face && <img alt="" src={pairAsset(face[1])} draggable="false" />}
                      {found && <span className="pairGameMark"><Check /></span>}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>}
          {victory && <div className="pairGameResult" role="status">
            <img className="pairGameGoat" src={pairAsset("goat")} alt="Козлёнок в новогодней шапке" />
            <div className="pairGamePrize">
              {reward ? <div><p>Номер телефона</p>{rewardNumber(h, s, "pairGameDigits")}</div> : <p>Цифры сохранены</p>}
            </div>
          </div>}
        </div>
        <ErrorText text={error} />
        {stage === "ready" ? <Btn onClick={() => startGame()}>Начать игру</Btn>
          : stage === "won" ? <Btn onClick={() => setStage("reward")}>Посмотреть цифры</Btn>
          : reward ? <Btn onClick={() => startGame()}>Сыграть ещё раз</Btn>
          : stage === "saveError" ? <Btn onClick={() => saveResult(matches)}>Сохранить результат</Btn>
          : ["loading", "saving"].includes(stage) ? <Btn disabled>Подожди…</Btn>
          : <Btn soft onClick={() => startGame()}><RefreshCw />Начать заново</Btn>}
      </div>
    );
  };
}
