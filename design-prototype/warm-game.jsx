import { newWarmPlan, warmOrder, warmRoundCount } from "./editor/warm-rules.mjs";

export function createWarm({ h, state, ref, effect, Btn, ErrorText, Loader, Check }) {
  return function WarmGame({ demo, linked, accountLogin, login, art, stylesheet }) {
    const { s, portal, complete, closed, home } = demo;
    const [stage, setStage] = state(s.warmWon ? "reward" : "ready");
    const [round, setRound] = state(s.warmWon ? warmRoundCount - 1 : 0);
    const [plan, setPlan] = state([]);
    const [order, setOrder] = state([0, 1, 2]);
    const [step, setStep] = state(0);
    const [picked, setPicked] = state(-1);
    const [error, fail] = state("");
    const [styled, setStyled] = state(!stylesheet);
    const answers = ref([]), active = ref(true), busy = ref(false);
    const current = plan[round];
    const duration = 540 - round * 65;

    effect(() => {
      active.current = true;
      if (stylesheet) {
        const previous = document.querySelector("link[data-warm-style]");
        if (previous?.sheet) setStyled(true);
        else {
          const link = previous || document.createElement("link");
          link.rel = "stylesheet";
          link.href = stylesheet;
          link.dataset.warmStyle = "";
          link.onload = () => { if (active.current) setStyled(true); };
          link.onerror = () => { link.remove(); if (active.current) fail("Не удалось загрузить игру"); };
          if (!previous) document.head.append(link);
        }
      }
      return () => { active.current = false; };
    }, [stylesheet]);

    effect(() => {
      if (s.warmWon && stage === "ready") {
        setRound(warmRoundCount - 1);
        setStage("reward");
      }
    }, [s.warmWon, stage]);

    effect(() => {
      if (stage === "reveal") {
        const timer = setTimeout(() => setStage("shuffle"), 1550);
        return () => clearTimeout(timer);
      }
      if (stage !== "shuffle") return;
      const timer = setTimeout(() => {
        if (step === current.swaps.length) {
          setStage("choose");
          return;
        }
        setOrder(warmOrder(current.swaps.slice(0, step + 1)));
        setStep(step + 1);
      }, duration);
      return () => clearTimeout(timer);
    }, [stage, step, round]);

    function playRound(index) {
      setRound(index);
      setOrder([0, 1, 2]);
      setStep(0);
      setPicked(-1);
      setStage("reveal");
    }

    async function startGame() {
      if (busy.current) return;
      busy.current = true;
      setStage("loading");
      fail("");
      try {
        const result = linked && !s.warmWon ? await portal.gameEvent("warmStart") : { plan: newWarmPlan() };
        if (!active.current) return;
        if (result.won) {
          complete(10, { warmWon: true });
          setRound(warmRoundCount - 1);
          setStage("reward");
          return;
        }
        if (!Array.isArray(result.plan) || result.plan.length !== warmRoundCount) throw Error("Не удалось начать игру");
        setPlan(result.plan);
        answers.current = [];
        playRound(0);
      } catch (e) {
        if (active.current) { fail(e.message); setStage(s.warmWon ? "reward" : "ready"); }
      } finally { busy.current = false; }
    }

    async function saveWin() {
      if (busy.current) return;
      busy.current = true;
      setStage("saving");
      fail("");
      try {
        if (linked && !s.warmWon) {
          const result = await portal.gameEvent("warmWin", { picks: answers.current });
          if (!result.won) throw Error("Результат не подтверждён");
        }
        if (!active.current) return;
        complete(10, { warmWon: true });
        setStage("won");
      } catch (e) {
        if (active.current) { fail(e.message); setStage("saveError"); }
      } finally { busy.current = false; }
    }

    function choose(position) {
      if (stage !== "choose") return;
      setPicked(position);
      if (order[position] !== current.target) {
        setStage("wrong");
        return;
      }
      answers.current = [...answers.current, position];
      setStage("correct");
    }

    if (accountLogin && !s.user.verified) return <Btn onClick={login}>Войти и сыграть</Btn>;
    if (closed(10) && !s.warmWon) return <div className="stack"><h3>Игра завершена</h3><Btn onClick={home}>Вернуться к календарю</Btn></div>;
    if (!styled) return error ? <ErrorText text={error} /> : <Loader text="Загружаем игру…" />;
    const copy = {
      ready: ["Как играть", "Следи за варежкой со снежинкой и найди её три раза"],
      loading: ["Готовим игру", "Подожди немного"],
      reveal: ["Запомни варежку", "Смотри, куда спрячется снежинка"],
      shuffle: ["Следи за варежкой", "Варежки перемешиваются"],
      choose: ["Где снежинка?", "Нажми на ту варежку, под которой она спряталась"],
      wrong: ["Почти!", "Снежинка под другой варежкой. Попробуй ещё раз"],
      correct: ["Верно!", "Ты нашёл снежинку"],
      saving: ["Все три раунда пройдены!", "Сохраняем результат…"],
      saveError: ["Не удалось сохранить результат", "Попробуй ещё раз"],
      won: ["Все три раунда пройдены!", "Открой заветные цифры"],
      reward: ["Две цифры открыты!", "Собери весь номер в других окошках"],
    };
    const [title, description] = copy[stage];
    const showing = ["reveal", "correct", "wrong", "saving", "saveError", "won"].includes(stage);
    const result = stage === "reward";
    return <div className="stack warmGame">
      <div className="starGameStatus">
        <div aria-live="polite"><h3>{title}</h3><p>{description}</p></div>
        <div className="starGameProgress" aria-label={`Раунд ${round + 1} из ${warmRoundCount}`}>
          <div className="starGameSegments" aria-hidden="true">
            {Array.from({ length: warmRoundCount }, (_, index) => <i key={index} className={index <= round ? (result ? "filled" : "shown") : ""} />)}
          </div><b>{round + 1} / {warmRoundCount}</b>
        </div>
      </div>
      <div className={"warmBoard" + (result ? " warmReward" : "")} role="group" aria-label="Варежки" style={{ "--shuffle-time": duration + "ms" }}>
        {[0, 1, 2].map(id => {
          const position = order.indexOf(id);
          const target = current?.target === id;
          const showSnow = showing && target;
          const swap = current?.swaps[step - 1];
          const moving = stage === "shuffle" && swap?.includes(position);
          return <div key={id} className={"warmMitten" + (moving ? " moving move" + (step % 2) : "") + (showSnow ? " revealed" : "")}
            style={{ "--position": position, "--lift": swap?.[0] === position ? "-26%" : "26%" }}>
            {showSnow && <span className="warmSnowflake" aria-hidden="true">❄</span>}
            <button type="button" disabled={stage !== "choose"} aria-label={`Варежка ${position + 1}`}
              onClick={() => choose(position)}>
              <img src={art} alt="" draggable="false" />
            </button>
            {["wrong", "correct"].includes(stage) && position === picked &&
              <span className={"warmMark " + stage} aria-label={stage === "correct" ? "Верно" : "Неверно"}>{stage === "correct" ? <Check aria-hidden="true" /> : "×"}</span>}
          </div>;
        })}
        {result && <div className="starGameDigits">
          <p>Часть номера телефона</p>
          <div className="starGameNumber" aria-label="Плюс семь, открыты цифры девять, ноль, шесть, семь, три и ноль">
            <strong>+7</strong>{[9, 0, 6, 7, 3, 0].map((digit, index) => <b key={index}>{digit}</b>)}<span>••</span><span>••</span>
          </div>
        </div>}
      </div>
      <ErrorText text={error} />
      {stage === "ready" ? <Btn onClick={startGame}>Начать игру</Btn>
        : stage === "wrong" ? <Btn onClick={() => playRound(round)}>Повторить раунд</Btn>
        : stage === "correct" ? <Btn onClick={() => round + 1 === warmRoundCount ? saveWin() : playRound(round + 1)}>{round + 1 === warmRoundCount ? "Открыть цифры" : "Следующий раунд"}</Btn>
        : stage === "won" ? <Btn onClick={() => setStage("reward")}>Открыть цифры</Btn>
        : result ? <Btn onClick={startGame}>Сыграть ещё раз</Btn>
        : stage === "saveError" ? <Btn onClick={saveWin}>Сохранить результат</Btn>
        : <Btn disabled>{stage === "choose" ? "Выбери варежку" : stage === "reveal" ? "Прячем снежинку" : stage === "shuffle" ? "Перемешиваем варежки" : "Подожди…"}</Btn>}
    </div>;
  };
}
