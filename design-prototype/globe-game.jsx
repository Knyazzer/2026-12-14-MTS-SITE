import { globeColumns, globeRows, globePieceCount, newGlobeOrder } from "./editor/globe-rules.mjs";

const size = 600, center = size / 2, radius = 294;
const w = size / globeColumns, height = size / globeRows;
const point = (x, y) => x + " " + y;
// Adjacent pieces use opposite sides of the same interlocking curve.
function edge(x, y, dx, dy, tab) {
  if (!tab) return "L" + point(x + dx, y + dy);
  const length = Math.hypot(dx, dy), nx = -dy / length * 18 * tab, ny = dx / length * 18 * tab;
  const at = (t, bump = 0) => point(x + dx * t + nx * bump, y + dy * t + ny * bump);
  return "L" + at(.33) + "C" + at(.43) + " " + at(.34, 1) + " " + at(.5, 1) +
    "S" + at(.57) + " " + at(.67) + "L" + at(1);
}
function puzzlePath(id) {
  const col = id % globeColumns, row = Math.floor(id / globeColumns);
  const x = col * w, y = row * height;
  const top = row ? -((row + col) % 2 ? 1 : -1) : 0;
  const right = col < globeColumns - 1 ? ((row + col + 1) % 2 ? 1 : -1) : 0;
  const bottom = row < globeRows - 1 ? ((row + col + 1) % 2 ? 1 : -1) : 0;
  const left = col ? -((row + col) % 2 ? 1 : -1) : 0;
  return "M" + point(x, y) + edge(x, y, w, 0, top) + edge(x + w, y, 0, height, right) +
    edge(x + w, y + height, -w, 0, bottom) + edge(x, y + height, 0, -height, left) + "Z";
}
const paths = Array.from({ length: globePieceCount }, (_, id) => puzzlePath(id));

export function createGlobe({ h, Fragment, state, ref, effect, Btn, ErrorText, Loader }) {
  return function GlobeGame({ demo, linked, accountLogin, login, art, stylesheet, city }) {
    const { s, portal, complete, closed, home } = demo;
    const [stage, setStage] = state(s.globeWon ? "reward" : "ready");
    const [order, setOrder] = state([]);
    const [placed, setPlaced] = state([]);
    const [selected, select] = state(null);
    const [sample, showSample] = state(false);
    const [message, setMessage] = state("");
    const [error, fail] = state("");
    const [styled, setStyled] = state(!stylesheet);
    const busy = ref(false), active = ref(true), progress = ref([]);

    effect(() => {
      active.current = true;
      if (stylesheet) {
        const previous = document.querySelector("link[data-globe-style]");
        if (previous?.sheet) setStyled(true);
        else {
          const link = previous || document.createElement("link");
          link.rel = "stylesheet";
          link.href = stylesheet;
          link.dataset.globeStyle = "";
          link.onload = () => { if (active.current) setStyled(true); };
          link.onerror = () => { link.remove(); if (active.current) fail("Не удалось загрузить игру"); };
          if (!previous) document.head.append(link);
        }
      }
      return () => { active.current = false; };
    }, [stylesheet]);
    effect(() => {
      if (s.globeWon && stage === "ready") setStage("reward");
    }, [s.globeWon, stage]);
    effect(() => {
      if (stage !== "preview") return;
      const timer = setTimeout(() => setStage("play"), 2400);
      return () => clearTimeout(timer);
    }, [stage]);

    async function startGame() {
      if (busy.current) return;
      busy.current = true;
      setStage("loading");
      fail("");
      try {
        const result = linked && !s.globeWon
          ? await portal.gameEvent("globeStart", { pieces: globePieceCount }) : { order: newGlobeOrder() };
        if (!active.current) return;
        if (result.won) {
          complete(11, { globeWon: true });
          setStage("reward");
          return;
        }
        if (result.order?.length !== globePieceCount) throw Error("Не удалось начать игру");
        setOrder(result.order);
        progress.current = [];
        setPlaced([]);
        select(null);
        showSample(false);
        setMessage("");
        setStage("preview");
      } catch (e) {
        if (active.current) { fail(e.message); setStage(s.globeWon ? "reward" : "ready"); }
      } finally { busy.current = false; }
    }

    async function saveWin() {
      if (busy.current) return;
      busy.current = true;
      setStage("saving");
      fail("");
      try {
        if (linked && !s.globeWon) {
          const result = await portal.gameEvent("globeWin", { placements: [...progress.current].sort((a, b) => a - b) });
          if (!result.won) throw Error("Результат не подтверждён");
        }
        if (!active.current) return;
        complete(11, { globeWon: true });
        setStage("won");
      } catch (e) {
        if (active.current) { fail(e.message); setStage("saveError"); }
      } finally { busy.current = false; }
    }

    function place(slot, id = selected) {
      if (stage !== "play" || sample || id === null || progress.current.includes(id)) return;
      if (id !== slot) { setMessage("Попробуй другое место"); return; }
      progress.current = [...progress.current, id];
      setPlaced(progress.current);
      select(null);
      setMessage("");
      if (progress.current.length === globePieceCount) saveWin();
    }

    if (accountLogin && !s.user.verified) return <Btn onClick={login}>Войти и сыграть</Btn>;
    if (closed(11) && !s.globeWon) return <div className="stack"><h3>Игра завершена</h3><Btn onClick={home}>Вернуться к календарю</Btn></div>;
    if (!styled) return error ? <ErrorText text={error} /> : <Loader text="Загружаем игру…" />;
    const result = stage === "reward";
    const full = sample || ["preview", "saving", "saveError", "won", "reward"].includes(stage);
    const count = ["won", "reward"].includes(stage) ? globePieceCount : placed.length;
    const copy = {
      ready: ["Как играть", `Собери город из ${globePieceCount} деталей внутри снежного шара`],
      loading: ["Готовим пазл", "Подожди немного"],
      preview: ["Запомни город", `Скоро картинка разделится на ${globePieceCount} деталей`],
      play: sample ? ["Образец", "Посмотри, как расположены детали"] : selected === null
        ? ["Собери город", "Выбери деталь или перетащи её в шар"] : ["Найди место для детали", "Нажми на подходящее место в шаре"],
      saving: ["Город собран!", "Сохраняем результат…"],
      saveError: ["Не удалось сохранить результат", "Попробуй ещё раз"],
      won: ["Город собран!", "Открой заветные цифры"],
      reward: ["Две цифры открыты!", "Собери весь номер в следующем окошке"],
    };
    const [title, description] = copy[stage];

    function piece(id) {
      const col = id % globeColumns, row = Math.floor(id / globeColumns);
      return <svg viewBox={`${col * w - 20} ${row * height - 20} ${w + 40} ${height + 40}`} aria-hidden="true">
        <defs>
          <clipPath id={`piece-${id}`}><path d={paths[id]} /></clipPath>
          <clipPath id={`piece-circle-${id}`}><circle cx={center} cy={center} r={radius} /></clipPath>
        </defs>
        <g clipPath={`url(#piece-circle-${id})`}>
          <image href={city} width={size} height={size} preserveAspectRatio="xMidYMid slice" clipPath={`url(#piece-${id})`} />
          <path d={paths[id]} fill="none" stroke="#fff9" strokeWidth="2" />
        </g>
        <circle cx={center} cy={center} r={radius} fill="none" stroke="#fff9" strokeWidth="2" clipPath={`url(#piece-${id})`} />
      </svg>;
    }

    function bank(ids, side) {
      return <div className={"globeBank " + side} role="group" aria-label="Детали пазла">
        {ids.map(id => <button key={id} type="button" className={selected === id ? "selected" : ""}
          disabled={placed.includes(id) || sample || stage !== "play"} draggable={!placed.includes(id) && stage === "play" && !sample}
          aria-label={`Деталь ${id + 1}`} aria-pressed={selected === id}
          style={{ visibility: placed.includes(id) ? "hidden" : undefined }}
          onClick={() => { select(id); setMessage(""); }}
          onDragStart={event => { select(id); setMessage(""); event.dataTransfer.setData("text/plain", String(id)); event.dataTransfer.effectAllowed = "move"; }}>
          {piece(id)}
        </button>)}
      </div>;
    }

    return <div className="stack globeGame">
      <div className="starGameStatus">
        <div aria-live="polite"><h3>{title}</h3><p>{description}</p></div>
        <b className="globeCount" aria-label={`Собрано ${count} из ${globePieceCount}`}>{count} / {globePieceCount}</b>
      </div>
      <div className={"globeBoard" + (result ? " globeReward" : "") + (stage === "play" && !sample ? " globePlaying" : "")}>
        {["ready", "loading"].includes(stage) ? <img className="globeIntro" src={art} alt="Снежный шар" />
          : <Fragment>
            {stage === "play" && !sample && bank(order.slice(0, globePieceCount / 2), "left")}
            <div className="globePuzzle">
              <svg viewBox="0 0 600 600" aria-label={`Зимний город. Собрано деталей ${count} из ${globePieceCount}`}>
                <defs>
                  <clipPath id="city-circle"><circle cx={center} cy={center} r={radius} /></clipPath>
                  {paths.map((path, id) => <clipPath key={id} id={`slot-${id}`}><path d={path} /></clipPath>)}
                </defs>
                <g clipPath="url(#city-circle)">
                  <circle cx={center} cy={center} r={radius} fill="#969cd6" />
                  {full ? <image href={city} width={size} height={size} preserveAspectRatio="xMidYMid slice" /> :
                    paths.map((path, id) => {
                      const solved = placed.includes(id);
                      return <g key={id}>
                        {solved ? <image href={city} width={size} height={size} preserveAspectRatio="xMidYMid slice" clipPath={`url(#slot-${id})`} pointerEvents="none" /> : null}
                        <path d={path} fill={solved ? "transparent" : "#b0b4e688"} stroke="#ffffff40" strokeWidth="2"
                          className={!solved && selected !== null ? "globeSlot" : ""}
                          pointerEvents={solved ? "none" : undefined} role={solved ? undefined : "button"} tabIndex={solved ? undefined : 0}
                          aria-label={solved ? undefined : `Ряд ${Math.floor(id / globeColumns) + 1}, место ${id % globeColumns + 1}`}
                          onClick={() => place(id)} onKeyDown={event => { if (["Enter", " "].includes(event.key)) { event.preventDefault(); place(id); } }}
                          onDragOver={event => { if (!solved) event.preventDefault(); }}
                          onDrop={event => { event.preventDefault(); const value = event.dataTransfer.getData("text/plain"); if (/^\d+$/.test(value)) place(id, Number(value)); }} />
                      </g>;
                    })}
                </g>
                <circle cx="300" cy="300" r="296" fill="none" stroke="#ffffffcc" strokeWidth="5" pointerEvents="none" />
                <path d="M66 166 Q100 94 174 60" fill="none" stroke="#ffffff9c" strokeWidth="13" strokeLinecap="round" pointerEvents="none" />
              </svg>
            </div>
            {stage === "play" && !sample && bank(order.slice(globePieceCount / 2), "right")}
          </Fragment>}
        {result && <div className="starGameDigits">
          <p>Часть номера телефона</p>
          <div className="starGameNumber" aria-label="Плюс семь, открыты цифры 90673033">
            <strong>+7</strong>{[9, 0, 6, 7, 3, 0, 3, 3].map((digit, index) => <b key={index}>{digit}</b>)}<span>••</span>
          </div>
        </div>}
      </div>
      {message && <p className="muted" role="status">{message}</p>}
      <ErrorText text={error} />
      {stage === "ready" ? <Btn onClick={startGame}>Начать игру</Btn>
        : stage === "play" ? <div className="globeActions"><Btn soft onClick={() => { showSample(!sample); setMessage(""); }}>{sample ? "К пазлу" : "Образец"}</Btn><Btn onClick={startGame}>Начать заново</Btn></div>
        : stage === "won" ? <Btn onClick={() => setStage("reward")}>Открыть цифры</Btn>
        : result ? <Btn onClick={startGame}>Сыграть ещё раз</Btn>
        : stage === "saveError" ? <Btn onClick={saveWin}>Сохранить результат</Btn>
        : <Btn disabled>{stage === "preview" ? "Запомни картинку" : "Подожди…"}</Btn>}
    </div>;
  };
}
