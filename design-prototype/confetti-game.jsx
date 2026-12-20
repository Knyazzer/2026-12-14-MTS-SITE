import { confettiDuration, confettiGoal, confettiMissLimit, missedConfetti, newConfettiPlan } from "./editor/confetti-rules.mjs";

const palettes = [
  [[137,0,29], [247,1,39], [255,82,89], [255,195,187]],
  [[9,28,133], [25,88,233], [92,155,255], [215,239,255]],
  [[175,171,208], [240,238,251], [255,254,255], [255,255,255]],
  [[61,64,99], [155,161,188], [215,222,239], [255,255,255]],
];
const clamp = (n, low, high) => Math.min(high, Math.max(low, n));
const colorTables = palettes.map(palette => Array.from({ length: 256 }, (_, i) => {
  const position = i / 255 * 2.9999, segment = Math.floor(position);
  return "rgb(" + palette[segment].map((value, channel) =>
    Math.round(value + (palette[segment + 1][channel] - value) * (position - segment))).join(",") + ")";
}));
const decor = [[1,52,158,101,-.56],[3,42,96,190,.86],[2,33,105,70,.39],[0,32,148,233,.41],
  [3,46,400,242,-.72],[1,58,487,192,.4],[2,34,510,72,-.55],[1,31,417,26,-.42],
  [3,39,262,38,-.71],[1,26,231,295,.44],[0,30,463,293,-.48],[2,26,351,298,-.5]];

function drawRibbon(ctx, x, y, size, color, angle, phase, seed = 0) {
  if (size < .3) return;
  const variation = n => (Math.sin(seed * 2.43 + n * 3.79) + 1) / 2;
  const bend = .073 + .097 * variation(1);
  const arc = 3.55 + 2.55 * variation(2);
  const twist = 1.3 + 2.5 * variation(3);
  const width = size * (.35 + .17 * variation(4)) / 2;
  const segments = size > 26 ? 24 : 12;
  const top = [], bottom = [];
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  const gradient = ctx.createLinearGradient(-size / 2, 0, size / 2, 0);
  const colors = colorTables[color];
  for (let i = 0; i <= segments; i++) {
    const u = i / segments - .5;
    const curve = arc * u + phase * .42, roll = twist * u + phase;
    const depth = width * (.26 + .74 * Math.abs(Math.cos(roll)));
    const cx = u * size, cy = Math.sin(curve) * bend * size;
    const offset = depth * .21 * Math.sin(roll + .6) + .09 * width * Math.cos(curve);
    top.push([cx - offset, cy - depth]);
    bottom.push([cx + offset, cy + depth]);
    const highlight = Math.max(0, Math.cos(curve * 1.35 + roll * .55 - .42)) ** 12;
    const light = clamp(.43 + .185 * Math.sin(curve - .72) + .15 * Math.cos(roll - .8) +
      .28 * highlight + .045 * Math.sin(curve * 2 + phase), 0, 1);
    gradient.addColorStop(i / segments, colors[Math.floor(light * 255)]);
  }
  ctx.beginPath();
  ctx.moveTo(...top[0]);
  for (const point of top.slice(1)) ctx.lineTo(...point);
  ctx.quadraticCurveTo(size * .54, (bottom[segments][1] + top[segments][1]) / 2, ...bottom[segments]);
  for (let i = segments - 1; i >= 0; i--) ctx.lineTo(...bottom[i]);
  ctx.quadraticCurveTo(-size * .53, (bottom[0][1] + top[0][1]) / 2, ...top[0]);
  ctx.closePath();
  ctx.shadowColor = "#443d8a25";
  ctx.shadowBlur = 3;
  ctx.shadowOffsetY = 2;
  ctx.fillStyle = gradient;
  ctx.fill();
  ctx.shadowColor = "transparent";
  ctx.strokeStyle = "#ffffff72";
  ctx.lineWidth = size * .014;
  ctx.stroke();
  if (size > 28 && color !== 2) {
    ctx.clip();
    ctx.fillStyle = color === 3 ? "#ffffff65" : "#ffffff75";
    for (let i = 1; i < 10; i++) {
      const index = (i * 7 + 6) % 21 + 1;
      const fraction = (Math.sin(i * 3.79 + seed) + 1) * .39 + .08;
      ctx.beginPath();
      ctx.arc(top[index][0], top[index][1] + (bottom[index][1] - top[index][1]) * fraction,
        size * (i % 3 === 0 ? .014 : .008), 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

function positions(plan, caught, elapsed, height) {
  const scale = clamp(Math.sqrt(height / 336), 1, 1.4);
  return plan.flatMap(item => {
    const age = elapsed - item.delay;
    if (caught.some(point => point.id === item.id) || age < 0 || age > item.duration) return [];
    const progress = age / item.duration, phase = item.phase + age / 600;
    return [{ ...item, phase, size: item.size * scale,
      x: clamp(item.x + Math.sin(phase) * 28, 29, 573),
      y: height * progress, angle: item.angle + Math.sin(phase * .7) * .75 }];
  });
}

export function createConfetti({ h, state, ref, effect, Btn, ErrorText, Loader }) {
  return function ConfettiGame({ demo, linked, accountLogin, login, art, stylesheet }) {
    const { s, portal, complete, home, closed } = demo;
    const [stage, setStage] = state(s.confettiWon ? "reward" : "ready");
    const [count, setCount] = state(s.confettiWon ? confettiGoal : 0);
    const [seconds, setSeconds] = state(confettiDuration / 1000);
    const [misses, setMisses] = state(0);
    const [notice, setNotice] = state("");
    const [error, setError] = state("");
    const [styled, setStyled] = state(!stylesheet);
    const field = ref(null), canvas = ref(null), plan = ref([]), caught = ref([]);
    const elapsed = ref(0), visible = ref([]), focused = ref(null), spark = ref(null);
    const active = ref(true), busy = ref(false), timer = ref(null);

    effect(() => {
      active.current = true;
      if (stylesheet) {
        const existing = document.querySelector('link[data-confetti-style]');
        if (existing?.sheet) setStyled(true);
        else {
          const link = existing || document.createElement("link");
          link.rel = "stylesheet";
          link.href = stylesheet;
          link.dataset.confettiStyle = "";
          link.onload = () => { if (active.current) setStyled(true); };
          link.onerror = () => { link.remove(); if (active.current) setError("Не удалось загрузить игру"); };
          if (!existing) document.head.append(link);
        }
      }
      return () => { active.current = false; clearTimeout(timer.current); };
    }, [stylesheet]);
    effect(() => {
      if (s.confettiWon && stage === "ready") { setCount(confettiGoal); setStage("reward"); }
    }, [s.confettiWon, stage]);
    effect(() => {
      if (stage !== "burst") return;
      const id = setTimeout(() => setStage("play"), 850);
      return () => clearTimeout(id);
    }, [stage]);
    effect(() => {
      if (!styled || !canvas.current) return;
      let frame, stamp = performance.now(), start = stamp;
      const draw = now => {
        const rect = field.current?.getBoundingClientRect();
        if (!rect?.width || !rect.height) return;
        const height = 602 * rect.height / rect.width;
        const ratio = Math.min(2, window.devicePixelRatio || 1);
        const widthPixels = Math.round(rect.width * ratio), heightPixels = Math.round(rect.height * ratio);
        const surface = canvas.current;
        if (surface.width !== widthPixels || surface.height !== heightPixels) {
          surface.width = widthPixels;
          surface.height = heightPixels;
        }
        const ctx = surface.getContext("2d");
        ctx.setTransform(surface.width / 602, 0, 0, surface.height / height, 0, 0);
        ctx.clearRect(0, 0, 602, height);
        if (stage === "play") {
          elapsed.current = Math.min(confettiDuration, elapsed.current + now - stamp);
          setSeconds(Math.ceil((confettiDuration - elapsed.current) / 1000));
          const missed = missedConfetti(plan.current, caught.current, elapsed.current);
          setMisses(Math.min(missed, confettiMissLimit));
          if (missed >= confettiMissLimit) {
            setStage("missed");
            return;
          }
          if (elapsed.current >= confettiDuration) {
            setStage("timeout");
            return;
          }
        }
        stamp = now;
        if (["play", "paused", "timeout", "missed"].includes(stage)) {
          visible.current = positions(plan.current, caught.current, elapsed.current, height);
          for (const item of visible.current) {
            drawRibbon(ctx, item.x, item.y, item.size, item.color, item.angle, item.phase, item.id);
            if (item.id === focused.current) {
              ctx.strokeStyle = "#293eaa";
              ctx.lineWidth = 2;
              ctx.beginPath();
              ctx.arc(item.x, item.y, item.size * .72, 0, Math.PI * 2);
              ctx.stroke();
            }
          }
          if (spark.current) {
            const age = (now - spark.current.time) / 500;
            if (age >= 1) spark.current = null;
            else {
              ctx.save();
              ctx.globalAlpha = 1 - age;
              ctx.fillStyle = "#ff0032";
              ctx.strokeStyle = "#fff";
              ctx.lineWidth = 4;
              ctx.font = "700 22px Arial";
              ctx.textAlign = "center";
              const { x, y } = spark.current;
              ctx.strokeText("+1", x, Math.max(20, y - age * 45));
              ctx.fillText("+1", x, Math.max(20, y - age * 45));
              ctx.restore();
            }
          }
        } else {
          visible.current = [];
          const burst = stage === "burst" ? (now - start) / 850 : 0;
          for (const [i, [color, size, x, y, angle]] of decor.entries()) {
            const wave = Math.sin((now - start) / 650 + i);
            drawRibbon(ctx, 301 + (x - 301) * (1 + burst * .5), height * y / 336 - 60 * burst + 115 * burst ** 2,
              size * (stage === "reward" ? .55 : 1), color, angle + wave * .15, i * .86 + wave * .3, i);
          }
          if (stage === "burst") {
            const travel = Math.max(0, burst - .22);
            ctx.globalAlpha = clamp((1 - burst) * 2.5, 0, 1);
            for (let i = 0; i < 28; i++) {
              const angle = -Math.PI + (i / 27) * Math.PI;
              const speed = 180 + (i % 7) * 36;
              drawRibbon(ctx, 309 + Math.cos(angle) * speed * travel,
                height * .42 + Math.sin(angle) * speed * travel + 100 * travel ** 2,
                (17 + (i % 5) * 6) * Math.min(1, travel * 8), i % 4, angle + travel * (i % 2 ? 3 : -3), i + travel * 3, i);
            }
            ctx.globalAlpha = 1;
          }
        }
        if (!["paused", "timeout", "missed"].includes(stage)) frame = requestAnimationFrame(draw);
      };
      frame = requestAnimationFrame(draw);
      return () => cancelAnimationFrame(frame);
    }, [stage, styled]);
    effect(() => {
      if (stage !== "play") return;
      const pause = () => { if (document.hidden) setStage("paused"); };
      document.addEventListener("visibilitychange", pause);
      return () => document.removeEventListener("visibilitychange", pause);
    }, [stage]);

    async function startGame() {
      if (busy.current) return;
      busy.current = true;
      setStage("loading");
      setError("");
      try {
        const result = linked && !s.confettiWon ? await portal.gameEvent("confettiStart") : { plan: newConfettiPlan() };
        if (!active.current) return;
        if (result.won) {
          complete(9, { confettiWon: true });
          setCount(confettiGoal);
          setStage("reward");
          return;
        }
        if (!Array.isArray(result.plan)) throw Error("Не удалось начать игру");
        plan.current = result.plan;
        elapsed.current = 0;
        caught.current = [];
        focused.current = null;
        spark.current = null;
        setNotice("");
        setCount(0);
        setSeconds(confettiDuration / 1000);
        setMisses(0);
        setStage("burst");
      } catch (e) {
        if (active.current) { setError(e.message); setStage("ready"); }
      } finally { busy.current = false; }
    }

    async function saveWin() {
      if (busy.current) return;
      busy.current = true;
      setStage("saving");
      try {
        if (linked && !s.confettiWon) {
          const result = await portal.gameEvent("confettiWin", { caught: caught.current });
          if (!result.won) throw Error("Результат не подтверждён");
        }
        if (!active.current) return;
        complete(9, { confettiWon: true });
        setStage("won");
      } catch (e) {
        if (active.current) { setError(e.message); setStage("saveError"); }
      } finally { busy.current = false; }
    }

    function collect(item) {
      if (stage !== "play" || busy.current || elapsed.current >= confettiDuration ||
        missedConfetti(plan.current, caught.current, elapsed.current) >= confettiMissLimit || !item) return;
      if (item.color !== 0) {
        setNotice("Лови только красные");
        clearTimeout(timer.current);
        timer.current = setTimeout(() => setNotice(""), 1050);
        return;
      }
      if (caught.current.some(point => point.id === item.id)) return;
      caught.current = [...caught.current, { id: item.id, at: Math.min(elapsed.current, item.delay + item.duration) }];
      setCount(caught.current.length);
      setNotice("");
      spark.current = { x: item.x, y: item.y, time: performance.now() };
      focused.current = null;
      if (caught.current.length === confettiGoal) saveWin();
    }
    function pointer(event) {
      if (stage === "ready") { startGame(); return; }
      if (stage !== "play" || event.button !== 0) return;
      const rect = field.current.getBoundingClientRect();
      const scale = 602 / rect.width;
      const x = (event.clientX - rect.left) * scale, y = (event.clientY - rect.top) * scale;
      const nearby = positions(plan.current, caught.current, elapsed.current, rect.height * scale)
        .map(item => ({ item, distance: Math.hypot(x - item.x, y - item.y) }))
        .filter(({ item, distance }) => distance <= Math.max(27, item.size * .64, 18 * scale))
        .sort((a, b) => a.distance + (a.item.color ? 70 : 0) - b.distance - (b.item.color ? 70 : 0));
      collect(nearby[0]?.item);
    }
    function keyboard(event) {
      if (!["ArrowLeft", "ArrowRight", " ", "Enter"].includes(event.key)) return;
      event.preventDefault();
      if (stage === "ready") { startGame(); return; }
      if (stage !== "play") return;
      const pieces = [...visible.current].sort((a, b) => a.x - b.x);
      if (!pieces.length) return;
      const current = pieces.findIndex(item => item.id === focused.current);
      if (event.key.startsWith("Arrow") || current < 0) {
        const direction = event.key === "ArrowLeft" ? -1 : 1;
        focused.current = pieces[current < 0 ? 0 : (current + direction + pieces.length) % pieces.length].id;
      } else collect(pieces[current]);
    }
    if (accountLogin && !s.user.verified) return <Btn onClick={login}>Войти и сыграть</Btn>;
    if (closed(9) && !s.confettiWon) return <div className="stack"><h3>Игра завершена</h3><Btn onClick={home}>Вернуться к календарю</Btn></div>;
    if (!styled) return error ? <ErrorText text={error} /> : <Loader text="Загружаем игру…" />;
    const copy = {
      ready: ["Как играть", "Можно пропустить не больше двух красных конфетти"],
      loading: ["Готовим хлопушку", "Подожди немного"],
      burst: ["Хлопушка сработала!", "Сейчас сверху посыплются конфетти"],
      play: ["Лови красные конфетти", "Нажимай на красные ленты, остальные пропускай"],
      paused: ["Игра на паузе", "Продолжай с того же места"],
      timeout: ["Время вышло", "Попробуй ещё раз"],
      missed: ["Три пропуска", "Попробуй ещё раз"],
      saving: [`${confettiGoal} из ${confettiGoal}!`, "Сохраняем результат…"],
      saveError: ["Не удалось сохранить результат", "Попробуй ещё раз"],
      won: [`${confettiGoal} из ${confettiGoal}!`, `Все ${confettiGoal} красных конфетти собраны!`],
      reward: ["Две цифры открыты!", "Собери весь номер в других окошках"],
    };
    const [title, description] = copy[stage];
    const showTimer = !["won", "reward"].includes(stage);
    return <div className="stack confettiGame">
      <p className="muted">У тебя 15 секунд! Поймай 12 красных конфетти и получи заветные цифры</p>
      <div className="starGameStatus confettiStatus">
        <div aria-live="polite"><h3>{title}</h3><p>{description}</p></div>
        <div className="confettiStats">
          {showTimer && <div className="confettiLimitRow"><div className={"confettiTimer" + (seconds <= 5 ? " urgent" : "")} role="timer"
            aria-label={`Осталось ${seconds} секунд`}>
            <span>Осталось</span><b>00:{String(seconds).padStart(2, "0")}</b>
          </div><div className={"confettiMisses" + (misses ? " hasMisses" : "")} aria-label={`Пропущено ${misses} из ${confettiMissLimit}`}>
            <span>Пропущено</span><b>{misses} / {confettiMissLimit}</b>
          </div></div>}
          <div className="starGameProgress" aria-label={`Поймано ${count} из ${confettiGoal}`}>
            <div className="confettiDots" aria-hidden="true">{Array.from({ length: confettiGoal }, (_, i) =>
              <i key={i} className={i < count ? "filled" : ""} />)}</div><b>{count} / {confettiGoal}</b>
          </div>
        </div>
      </div>
      <div className="confettiField" ref={field} tabIndex={0} role="group"
        aria-label="Игровое поле. Нажимай на красные конфетти. С клавиатуры выбирай стрелками, лови пробелом."
        onPointerDown={pointer} onKeyDown={keyboard}>
        <canvas ref={canvas} aria-hidden="true" />
        {["ready", "loading", "burst", "reward"].includes(stage) &&
          <img className={`confettiPopper ${stage}`} src={art} alt="" draggable="false" />}
        {stage === "paused" && <div className="confettiOverlay"><b>Пауза</b><Btn onClick={() => setStage("play")}>Продолжить</Btn></div>}
        {["timeout", "missed"].includes(stage) && <div className="confettiOverlay"><b>{count} / {confettiGoal}</b><p>{stage === "missed" ? "Три красных конфетти пропущены" : "Время вышло"}</p></div>}
        {stage === "won" && <div className="confettiVictory" aria-label="Все конфетти собраны">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M5 12l4 4L19 6" />
          </svg>
        </div>}
        {notice && stage === "play" && <span className="confettiNotice" role="status">{notice}</span>}
        {stage === "reward" && <div className="starGameDigits">
          <p>Часть номера телефона</p>
          <div className="starGameNumber" aria-label="Плюс семь, открыты цифры девять, ноль, шесть и семь">
            <strong>+7</strong><b>9</b><b>0</b><b>6</b><b>7</b><span>••</span><span>••</span><span>••</span>
          </div>
        </div>}
      </div>
      <ErrorText text={error} />
      {["ready", "timeout", "missed"].includes(stage) ? <Btn onClick={startGame}>{stage === "ready" ? "Начать игру" : "Попробовать снова"}</Btn>
        : stage === "play" ? <Btn soft onClick={() => setStage("paused")}>Ⅱ Пауза</Btn>
        : stage === "paused" ? <Btn onClick={() => setStage("play")}>Продолжить</Btn>
        : stage === "won" ? <Btn onClick={() => setStage("reward")}>Открыть цифры</Btn>
        : stage === "reward" ? <Btn onClick={startGame}>Сыграть ещё раз</Btn>
        : stage === "saveError" ? <Btn onClick={saveWin}>Сохранить результат</Btn>
        : <Btn disabled>{stage === "burst" ? "Приготовься" : "Подожди…"}</Btn>}
    </div>;
  };
}

export { createWarm } from "./warm-game";
export { createGlobe } from "./globe-game";
export { createStars, createPairs } from "./air-games";
