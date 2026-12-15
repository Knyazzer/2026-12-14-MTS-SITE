import { createRoot } from "react-dom/client";
import {
  useState as state,
  useRef as ref,
  useEffect as effect,
  useLayoutEffect,
  createContext,
  createElement,
  useContext,
} from "react";
import {
  Play,
  Pause,
  Volume2,
  VolumeX,
  Mic,
  Maximize2,
  Minimize2,
  Send,
  LockKeyhole,
  Gift,
  Image as Picture,
  Tv,
  ChevronRight,
  ChevronLeft,
  ChevronDown,
  X,
  Download,
  Heart,
  UserRound,
  RefreshCw,
  Copy,
  ArrowDown,
  SlidersHorizontal,
  Mail,
  Camera,
  ArrowLeft,
  Headphones,
  Clock,
  Check,
  CheckCircle2,
  LoaderCircle,
  Expand,
} from "lucide-react";
import {
  days,
  sample,
  questions,
  quizNoteTitles,
  quizResults,
  forecastStations,
  predictions,
  topics,
  jingle,
  backgrounds,
  captions,
  messages,
} from "./content";
import { sound, stopSound, save, share, picture } from "./media";
import { mix, source } from "./jingle";
import {
  accountLogin, allowedEmail, linked, logoutAccount, mailStatus, publicPreview, RequestForm, saveAccountCity, sendAccountCode,
  usePortal, verifyAccountCode, event as trackEvent,
} from "./editor/participant";
import { chatModerator, documentUrl, regions as trackRegions, siteDocuments } from "./editor/shared.mjs";
import { AudioMap, TraditionForm, MapEditor, regions as mapRegions } from "./audioMap";
import { mapRegionOf, regionOf } from "./map-geography.mjs";
import { ComdiPlayer, useRadioStream } from "./broadcast";
import { storyMaxLength, storyMinLength, storyTextError } from "./story-text.mjs";
const Ctx = createContext(null),
  useDemo = () => useContext(Ctx);
const kv = (k) => ART["img/kv/" + k + ".webp"],
  door = (n, s = "d") => ART["img/dv2/" + s + n + ".webp"];
const sleep = (t) => new Promise((r) => setTimeout(r, t)),
  short = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const range = (n) => Array.from({ length: n }, (_, i) => i + 1),
  stamp = () =>
    new Date().toLocaleTimeString("ru-RU", {
      hour: "2-digit",
      minute: "2-digit",
      timeZone: "Europe/Moscow",
    });
const doorSymbols = {
  1: "img/dv2/time.png",
  2: "img/dv2/music.png",
  3: "img/dv2/time-forecast.png",
  4: "img/dv2/megafon.png",
  5: "img/dv2/music.png",
  6: "img/dv2/growth.png",
  7: "img/dv2/location.svg",
  8: "img/dv2/podcast.png",
  9: "img/dv2/podcast.png",
  10: "img/dv2/podcast.png",
  11: "img/dv2/podcast.png",
  12: "img/dv2/present.png",
};
const doorBackColors = [
  "#b3b7f5", "#63a1fa", "#e31d20", "#3f65f2", "#d50712", "#cec9e3",
  "#99a7fb", "#dad5f3", "#df0f24", "#c6cbfb", "#2f81ff", "#c1c4fc",
];
const labels = {
  how: ["Как участвовать", "Три шага"],
  air: ["", "Хочу в\u00a0эфир!"],
  request: ["Радио МТС", "Заявка на эфир"],
  greetings: ["Радио МТС", "Передать привет"],
  profile: ["Участник", "Мой профиль"],
  help: ["Обратная связь", "Техническая поддержка"],
  login: [
    "Новогодний радиоэфир",
    "Вход",
    "Войди с помощью рабочей почты, чтобы открыть новогодние окошки, слушать эфир и общаться в чате.",
  ],
  review: ["Дизайн-прототип", "Сценарии"],
  logout: ["Мой профиль", "Выйти из аккаунта?"],
  policy: ["Документы", "Политика конфиденциальности"],
  rules: ["Документы", siteDocuments.rules],
  consent: ["Документы", siteDocuments.consent],
  reset: ["Дизайн-прототип", "Начать заново?"],
  gallery: ["Мой профиль", "Мои открытки"],
  connection: ["Подключение", "Нет связи"],
  chat: ["Эфир", "Чат эфира"],
  traditions: ["23 декабря · Прямой эфир", "Поделиться традицией"],
  mapEditor: ["Дизайн-прототип · №7", "Пульт редакции"],
};
function blank() {
  return {
    user: sample,
    visited: [],
    done: [],
    songs: [],
    stories: [],
    guesses: {},
    cards: [],
    posts: [],
    chatDraft: "",
    chatMode: "normal",
    cardTimes: [],
    forecasts: {},
    likes: [],
    job: null,
    quiz: null,
    mix: null,
  };
}
function Btn({ children, soft, variant = soft ? "secondary" : "", styleName = "", ...props }) {
  return (
    <button type="button" className={["button", variant, styleName].filter(Boolean).join(" ")} {...props}>
      {children}
    </button>
  );
}
function Line({ title, children }) {
  return (
    <label className="line">
      <span>{title}</span>
      {children}
    </label>
  );
}
function ErrorText({ text, id }) {
  return text ? (
    <p id={id} role="alert" className="error">
      {text}
    </p>
  ) : null;
}
function Loader({ text }) {
  return (
    <div className="load" role="status">
      <LoaderCircle />
      {text}
    </div>
  );
}
function Intro({ exit }) {
  effect(() => {
    let tm = setTimeout(exit, short() ? 15 : 1150);
    return () => clearTimeout(tm);
  }, []);
  return (
    <div className="intro" onClick={exit}>
      <Wave />
      <h1>
        Новогодняя
        <br />
        распаковка
      </h1>
      <p>12 окошек новогоднего эфира</p>
    </div>
  );
}
function Wave() {
  return (
    <span className="wave">
      {range(9).map((i) => (
        <i key={i} style={{ animationDelay: -i * 0.18 + "s" }} />
      ))}
    </span>
  );
}
const reviewing =
  window.parent !== window && location.href === "about:srcdoc" && window.name === "mts-review";
if ("scrollRestoration" in history) history.scrollRestoration = "manual";
const toTop = () => {
  window.scrollTo(0, 0);
  requestAnimationFrame(() => window.scrollTo(0, 0));
};
const emptyMap = () => ({ votes: [], files: {}, traditions: [] });
function App() {
  const [scene, setScene] = state(0),
    [s, set] = state(blank),
    [mapData, setMapData] = state(emptyMap),
    [screen, change] = state(null),
    [intro, start] = state(true),
    [phase, mode] = state(0),
    [big, grow] = state(false),
    [notice, note] = state(""),
    [offline, down] = state(false),
    [playing, listen] = state(""),
    [jobError, setJobError] = state(false);
  const radio = useRadioStream();
  const timer = ref(),
    session = ref(0),
    before = ref(null),
    historyOpen = ref(false),
    opener = ref(null),
    requestClose = ref(null),
    account = ref(sample.email);
  const identify = (user) => {
    let key = norm(user.email);
    if (account.current !== key) {
      account.current = key;
      session.current++;
      set({
        ...blank(),
        user,
        ...(mapData.votes.some((x) => x.account === key) ? { done: [7], visited: [7] } : {}),
      });
      setJobError(false);
    } else patch({ user });
  };
  const patch = (o) => set((old) => ({ ...old, ...(typeof o === "function" ? o(old) : o) }));
  const notify = (m) => {
    clearTimeout(timer.current);
    note(m);
    timer.current = setTimeout(() => note(""), 3000);
  };
  const portal = usePortal(s.user, mode, patch, setMapData, notify, (member) => identify(member || sample));
  function stop() {
    radio.stop();
    stopSound();
    listen("");
  }
  const home = () => {
    before.current = null;
    change(null);
    note("");
    if (historyOpen.current) {
      historyOpen.current = false;
      history.back();
    }
    setTimeout(() => opener.current?.focus({ preventScroll: true }), 35);
  };
  const go = (id) => {
    if (!id) {
      home();
      return;
    }
    if (!screen) {
      opener.current = document.activeElement;
      if (!reviewing && !historyOpen.current) {
        try {
          history.pushState({ proto: true }, "", "#preview");
          historyOpen.current = true;
        } catch {}
      }
    }
    before.current = screen;
    change(id);
    note("");
  };
  const leave = () => {
    if (screen === "login") return;
    if (["rules", "consent", "policy", "help", "reset", "logout", "gallery"].includes(screen) && before.current) {
      change(before.current);
      before.current = null;
      return;
    }
    home();
  };
  effect(() => {
    if (accountLogin && portal.memberReady && !s.user?.verified && screen === null) change("login");
    if (accountLogin && s.user?.verified && screen === "login") change(null);
  }, [portal.memberReady, s.user?.verified, screen]);
  effect(() => {
    let onBack = () => {
      if (!historyOpen.current || !requestClose.current) return;
      try {
        history.pushState({ proto: true }, "", "#preview");
      } catch {
        historyOpen.current = false;
      }
      requestClose.current();
    };
    window.addEventListener("popstate", onBack);
    return () => window.removeEventListener("popstate", onBack);
  }, []);
  const complete = (n, o = {}) => patch((old) => ({ ...o, done: [...new Set([...old.done, n])] }));
  const visit = (n) => {
    patch((old) => ({ visited: [...new Set([...old.visited, n])] }));
    go(n);
  };
  const phaseTo = (v, open = null) => {
    stop();
    down(false);
    mode(v);
    grow(v >= 8 && v <= 12);
    if (open) {
      if (typeof open === "number") visit(open);
      else go(open);
      before.current = null;
    } else home();
    toTop();
  };
  const live = phase >= 8 && phase <= 12,
    after = phase === 13,
    available = (n) => !phase || n <= phase || (n === 4 && Boolean(s.publishedStories?.length)),
    closed = (n) => after || (n > 7 && n < phase && n < 12);
  const reset = () => {
    if (linked) {
      location.reload();
      return;
    }
    draft = { ...sample };
    loginStep = null;
    account.current = sample.email;
    session.current++;
    set(blank());
    setMapData(emptyMap());
    setJobError(false);
    phaseTo(0);
    start(true);
  };
  const create = async (photo, bg, tx, fail) => {
    const token = session.current;
    patch({ job: "В очереди" });
    await sleep(1300);
    if (token !== session.current) return;
    patch({ job: "Рисуем открытку…" });
    await sleep(2100);
    if (token !== session.current) return;
    try {
      if (fail) throw Error();
      let file = await picture(6, { photo, bg, tx });
      if (token !== session.current) return;
      if (linked) await portal.submit("cards", { text: captions[tx], media: file });
      if (token !== session.current) return;
      setJobError(false);
      patch((old) => ({
        job: null,
        cards: [file, ...old.cards],
        cardTimes: [stamp(), ...old.cardTimes],
        done: [...new Set([...old.done, 6])],
      }));
      notify("Открытка готова и сохранена в профиле");
    } catch {
      patch({ job: "Ошибка" });
      setJobError(false);
      notify("Не удалось создать открытку. Попробуй еще раз");
    }
  };
  const modal = screen || (!s.user ? "login" : null);
  effect(() => {
    if (!reviewing) return;
    function showStep(e) {
      if (e.source !== window.parent || e.data?.project !== "mts-review") return;
      let n = e.data.step;
      if (
        ![
          "home",
          "login",
          "profile",
          "gallery",
          "how",
          "help",
          "air",
          "logout",
          "week",
          "show",
          "end",
          "chat",
          "lost",
          "review",
          "retry",
          "reject",
          "restart",
          "code",
          "final",
          "pause",
          "consent",
          "policy",
          "selection",
          "postgame",
          "traditions",
          "mapFinal",
          "mapEditor",
          ...range(12),
        ].includes(n)
      )
        return;
      if (n === "restart") return reset();
      setScene((v) => v + 1);
      start(false);
      if (!s.user) identify(sample);
      setJobError(n === "retry");
      patch({ chatMode: n === "reject" ? "reject" : n === "pause" ? "pause" : "normal" });
      if (typeof n === "number") return phaseTo(0, n);
      if (n === "login" || n === "code") {
        draft = { ...sample };
        loginStep = n === "code" ? Date.now() + 60000 : null;
      }
      if (n === "selection") {
        phaseTo(1);
        return;
      }
      if (n === "postgame") {
        phaseTo(10, 9);
        return;
      }
      if (n === "mapFinal") return phaseTo(8, 7);
      if (n === "traditions") return phaseTo(8, "traditions");
      if (n === "retry") return phaseTo(0, 6);
      if (n === "lost") {
        phaseTo(8);
        down(true);
        return;
      }
      if (n === "chat" || n === "reject" || n === "pause") return phaseTo(8, "chat");
      if (["home", "week", "show", "end", "final"].includes(n))
        return phaseTo({ home: 0, week: 5, show: 8, end: 13, final: 12 }[n]);
      phaseTo(0, n === "code" ? "login" : n);
    }
    window.addEventListener("message", showStep);
    return () => window.removeEventListener("message", showStep);
  });

  const ctx = {
    portal,
    mapData,
    setMapData,
    s,
    identify,
    requestClose,
    patch,
    complete,
    notify,
    go,
    leave,
    visit,
    home,
    phase,
    phaseTo,
    live,
    after,
    closed,
    available,
    big,
    grow,
    offline,
    down,
    radio,
    playing,
    listen,
    stop,
    reset,
    create,
    jobError,
    setJobError,
    notice,
    modal,
  };
  return (
    <Ctx.Provider value={ctx}>
      <div className="backdrop" />
      {s.user && (accountLogin && !s.user.verified ? (
        <div className="layout participant-guest">
          <header><img className="logo" src={kv("mts-logo")} alt="МТС" /></header>
        </div>
      ) : <HomePage key={scene} />)}
      {!modal && !reviewing && !publicPreview && (
        <button className="scenarios" onClick={() => go("review")} title="Сценарии прототипа">
          <SlidersHorizontal size={15} />
          Сценарии
        </button>
      )}
      {modal && <Modal key={scene + "-" + modal} id={modal} />}
      {!modal && notice && (
        <div className="toast" role="status">
          {notice}
        </div>
      )}
      {intro && <Intro exit={() => start(false)} />}
    </Ctx.Provider>
  );
}
function DocumentLink({ kind, children, className }) {
  const { portal, go } = useDemo();
  const text = children || siteDocuments[kind];
  return portal.documents.includes(kind) ? (
    <a className={className} href={documentUrl(kind)} target="_blank" rel="noopener">{text}</a>
  ) : (
    <button type="button" className={className} onClick={() => go(kind)}>{text}</button>
  );
}
function HomePage() {
  const {
    portal: { config },
    s,
    go,
    live,
    after,
    big,
    phase,
    visit: visitLive,
  } = useDemo();
  return (
    <div className={"layout " + (live ? "live " : "") + (big ? "expanded" : "")}>
      <header>
        <img className="logo" src={kv("mts-logo")} alt="МТС" />
        <Btn soft styleName="guide" onClick={() => go("how")}>
          Как участвовать
        </Btn>
        <span className="date">
          <i />
          {live ? "В эфире" : after ? "Эфир завершен" : config.header}
        </span>
        {(!publicPreview || s.user.verified) && <div className="account">
          <button onClick={() => go("profile")} aria-label="Мой профиль">
            <UserRound />
            <span>
              {s.user.first} {s.user.last}
            </span>
            {s.job && <b className="jobDot" aria-label={s.job} />}
          </button>
          <Btn variant="alternate" onClick={() => go("logout")}>Выйти</Btn>
        </div>}
      </header>
      <div className="broadcastLayout">
        {big && <div className="expandedVid" aria-hidden="true" />}
        <main>
          <Calendar key={phase} />
          <aside id="broadcast">
            <div className="panel videoBox">
              <Broadcast />
              <div className="videoDetails">
                <small>Видеоэфир</small>
                <strong>{live ? "Прямой эфир" : after ? "Запись эфира" : config.header}</strong>
                <span>Ведущие, гости и приветы коллег</span>
                <Btn onClick={() => go("air")}>
                  <Mic />
                  Хочу в эфир
                </Btn>
              </div>
            </div>
            <RadioBar />
            {live && (
              <Btn onClick={() => visitLive(phase)}>
                {phase === 12 ? "Открыть финал" : "Ответить в окошке №" + phase}
                <ChevronRight />
              </Btn>
            )}
            {live && (
              <Btn soft onClick={() => go("traditions")}>
                <Gift />
                Поделиться традицией
              </Btn>
            )}
            {config.chat && <Chat />}
          </aside>
        </main>
      </div>
      <footer>
        <Btn soft onClick={() => go("how")}>Как участвовать</Btn>Новогодний радиоэфир <span>·</span>
        <DocumentLink kind="consent" />
        <span>·</span>
        <DocumentLink kind="rules" />
        <span>·</span>
        <button onClick={() => go("help")}>Техническая поддержка</button>
      </footer>
    </div>
  );
}
function Calendar() {
  let { phase, s, available, visit, notify } = useDemo();
  let [feature, show] = state(phase > 0 && phase <= 12 ? phase : 1),
    [active, turn] = state(0),
    [hovered, hover] = state(0),
    [locked, shake] = state(0),
    finger = ref(0),
    swiped = ref(false),
    tm = ref();
  effect(() => () => clearTimeout(tm.current), []);
  function open(n) {
    if (active) return;
    if (!available(n)) {
      shake(n);
      setTimeout(() => shake(0), 430);
      notify(
        "Окошко " +
          n +
          " откроется " +
          (n < 8
            ? n + 15 + " декабря"
            : n === 12
              ? "в финале эфира"
              : "23 декабря в " + (n < 10 ? "0" : "") + n + ":00 МСК"),
      );
      return;
    }
    turn(n);
    tm.current = setTimeout(
      () => {
        turn(0);
        visit(n);
      },
      short() ? 0 : 450,
    );
  }
  function tile(n, hero = false) {
    const done = s.done.includes(n) && available(n);
    const seen = done || (s.visited.includes(n) && available(n));
    return (
      <button
        aria-label={
          "Окошко " +
          n +
          ". " +
          days[n][1] +
          (!available(n) ? ", закрыто" : done ? ", выполнено" : seen ? ", открыто" : "")
        }
        key={n}
        className={[
          "tile",
          seen ? "seen" : "",
          active === n ? "opening" : "",
          n === phase && !done ? "current" : "",
          !available(n) ? "locked" : "",
          locked === n ? "shake" : "",
          hero ? (n === 6 || n === 12 ? "tall" : n === 7 ? "wide" : "") : "",
        ].join(" ")}
        style={{ "--door-back": doorBackColors[n - 1], gridArea: hero ? undefined : "n" + n }}
        onPointerMove={(e) => {
          if (e.pointerType === "mouse" && available(n)) hover(n);
        }}
        onPointerLeave={() => hover(0)}
        onClick={() => {
          if (!hero || !swiped.current) open(n);
        }}
      >
        {(seen || active === n || hovered === n) && <img src={door(n, "o")} alt="" />}
        {(seen || active === n) && <img className="symbol" src={ART[doorSymbols[n]]} alt="" />}
        <span className="leaf" aria-hidden="true">
          <img draggable="false" src={door(n)} alt="" />
        </span>
        {!available(n) && (
          <span className="lockedDate">
            <LockKeyhole />
            {n <= 7
              ? "Откроется " + (n + 15) + " декабря"
              : "Откроется в эфире"}
          </span>
        )}
      </button>
    );
  }
  function slide(d) {
    show((v) => ((v + 11 + d) % 12) + 1);
  }
  return (
    <section className="advent">
      <h1>Новогодняя распаковка</h1>
      <p>12 окошек до финала. Каждый день новое задание на пару минут</p>
      <div
        className="feature"
        onTouchStart={(e) => {
          swiped.current = false;
          finger.current = e.touches[0].clientX;
        }}
        onTouchEnd={(e) => {
          let dx = e.changedTouches[0].clientX - finger.current;
          if (Math.abs(dx) > 40) {
            swiped.current = true;
            slide(dx < 0 ? 1 : -1);
          }
        }}
      >
        <button aria-label="Предыдущее окошко" onClick={() => slide(-1)}>
          <ChevronLeft />
        </button>
        {tile(feature, true)}
        <button aria-label="Следующее окошко" onClick={() => slide(1)}>
          <ChevronRight />
        </button>
      </div>
      <div className="board">
        {range(12).map((n) => tile(n))}
        <div className="decor" aria-hidden="true">
          <div>
            <img src={kv("ball-frost")} />
          </div>
          <div>
            <img src={kv("ball-blue")} />
          </div>
          <img className="bigMic" src={kv("mic")} />
        </div>
      </div>
    </section>
  );
}
function Broadcast() {
  const [activated, activate] = state(!publicPreview);
  const {
    radio,
    offline,
    down,
    modal,
    live,
    big,
    grow,
    portal: { config },
  } = useDemo();
  // The widget owns its audio controls. Disconnect that frame while playing a
  // different source so two streams cannot play over one another.
  const interrupted =
    config.visibility === "off" ||
    (config.visibility === "live" && !live) ||
    radio.active ||
    offline ||
    [5, 7, 12, "mapEditor"].includes(modal);
  return (
    <div className={"cinema " + (interrupted || !activated ? "pre" : "")}>
      {!interrupted && activated ? (
        config.video ? (
          <iframe
            className="comdiPlayer"
            title="Видеоэфир"
            sandbox="allow-scripts allow-presentation"
            allowFullScreen
            src={config.video}
          />
        ) : (
          <ComdiPlayer isolate={linked} />
        )
      ) : (
        <>
          <img className="pBall leftBall" src={kv("ball-blue")} alt="" />
          <img className="pBall rightBall" src={kv("ball-frost")} alt="" />
          <img className="posterMic" src={kv("mic")} alt="" />
          <b className="brandline">
            Новогодняя
            <br />
            распаковка
          </b>
          <img className="pLogo" src={kv("mts-logo")} alt="" />
          {!interrupted && (
            <button type="button" className="vplay" aria-label="Подключить видеоэфир" onClick={() => activate(true)}>
              <Play aria-hidden="true" />
            </button>
          )}
          {offline ? (
            <button className="reconnect" onClick={() => down(false)}>
              <RefreshCw />
              Связь прервалась. Повторить
            </button>
          ) : (
            radio.active && (
              <button className="reconnect" onClick={() => { radio.stop(); activate(true); }}>
                <Tv />
                Вернуться к видео
              </button>
            )
          )}
        </>
      )}
      <button
        className="playerSize"
        type="button"
        aria-label={big ? "Свернуть видеоплеер" : "Развернуть видеоплеер"}
        aria-expanded={big}
        onClick={() => {
          grow(!big);
          if (!big) window.scrollTo({ top: 0, behavior: short() ? "instant" : "smooth" });
        }}
      >
        {big ? <Minimize2 aria-hidden="true" /> : <Maximize2 aria-hidden="true" />}
      </button>
    </div>
  );
}

function FinalGreeting() {
  const { playing, stop, listen, offline, down, notify } = useDemo(),
    on = playing === "fin";
  function toggle() {
    stop();
    if (on) return;
    listen("fin");
    sound(ART["final-demo.wav"], true).catch(() => {
      stop();
      notify("Не удалось включить звук");
    });
  }
  return (
    <div className={"cinema " + (on ? "on" : "")}>
      <img className="studio" src={ART["img/studio.webp"]} alt="Новогодняя студия" />
      <span className="onAir">Финал · демо</span>
      <button
        className="vplay"
        aria-label={on ? "Приостановить видео" : "Смотреть видео"}
        onClick={toggle}
        disabled={offline}
      >
        {on ? <Pause /> : <Play />}
      </button>
      {on && (
        <>
          <Wave />
          <div className="finalWords">С Новым 2027 годом!</div>
        </>
      )}
      {offline && (
        <button className="reconnect" onClick={() => down(false)}>
          <RefreshCw />
          Связь прервалась. Повторить
        </button>
      )}
    </div>
  );
}

function RadioBar() {
  const {
    radio,
    offline,
    down,
    stop,
    portal: { config },
  } = useDemo();
  const { status, level, volume, mute, active } = radio;
  const loading = status === "loading",
    error = status === "error";
  function toggle() {
    stop();
    if (active) return;
    if (offline) down(false);
    radio.start(config.stream);
  }
  return (
    <div className={"panel radio " + (active ? "on" : "")}>
      <button
        className="round"
        aria-label={
          loading
            ? "Отменить подключение"
            : active
              ? "Пауза"
              : error || offline
                ? "Повторить подключение к радио"
                : "Слушать эфир"
        }
        onClick={toggle}
        disabled={!config.stream && !active}
      >
        {loading ? (
          <LoaderCircle className="radioLoading" />
        ) : active ? (
          <Pause fill="currentColor" />
        ) : error || offline ? (
          <RefreshCw />
        ) : (
          <Play fill="currentColor" />
        )}
      </button>
      <div className="grow">
        <small>Радио</small>
        <strong>{config.title}</strong>
        <span role="status">
          {offline
            ? "Нет соединения"
            : error
              ? "Нет связи. Повторить"
              : loading
                ? "Подключаем радио…"
                : active
                  ? level
                    ? "Радио в эфире"
                    : "Звук выключен"
                  : config.subtitle}
        </span>
      </div>
      <div className="volume">
        <button aria-label={level ? "Отключить звук" : "Включить звук"} onClick={mute}>
          {level ? <Volume2 /> : <VolumeX />}
        </button>
        <input
          type="range"
          min="0"
          max="100"
          aria-label="Громкость"
          style={{ "--volume-level": level / 100 }}
          value={level}
          onChange={(e) => volume(+e.target.value)}
        />
      </div>
    </div>
  );
}
function Chat({ large = false }) {
  const { portal, s, patch, phase, after, offline, go, down, notify } = useDemo(),
    [unread, badge] = state(0),
    [up, scrolled] = state(false),
    list = ref(),
    locked = phase !== 0 && phase <= 7;
  const input = s.chatDraft,
    type = (chatDraft) => patch({ chatDraft }),
    paused = !!s.blocked || !!s.chatBlocked || ["pause", "block"].includes(s.chatMode);
  const chatStatus = offline ? "Нет связи" : after ? "Только чтение" : null;
  const bottom = () => {
    if (list.current) list.current.scrollTop = list.current.scrollHeight;
    badge(0);
    scrolled(false);
  };
  useLayoutEffect(bottom, [large, phase, offline]);
  useLayoutEffect(() => {
    if (!up || !s.posts.at(-1)?.host) bottom();
    else badge((n) => n + 1);
  }, [s.posts.length]);
  const post = (id) => {
    let text = input.trim();
    if ((!id && !text) || paused) return;
    if (linked) {
      if (offline) return notify("Нет связи. Текст сохранен");
      type("");
      portal.submit("chat", { text }).catch((e) => {
        patch((old) => ({ chatDraft: old.chatDraft || text }));
        notify(e.message);
      });
      return;
    }
    const key = id || Date.now();
    const status = offline ? "Ошибка сети" : "Отправляется",
      reject = s.chatMode === "reject";
    patch((st) => ({
      chatMode: offline ? st.chatMode : "normal",
      posts: id
        ? st.posts.map((m) => (m.id === key ? { ...m, status } : m))
        : [...st.posts, { id: key, text, status, time: stamp() }],
    }));
    if (!id) type("");
    const update = (status) =>
      patch((st) => ({ posts: st.posts.map((m) => (m.id === key ? { ...m, status } : m)) }));
    if (!offline) {
      setTimeout(() => update("На проверке"), 370);
      setTimeout(() => update(reject ? "Не опубликовано" : "Опубликовано"), 1900);
      if (!reject && !s.posts.some((x) => x.host))
        setTimeout(
          () =>
            patch((st) =>
              st.posts.some((m) => m.id === key) && !st.posts.some((m) => m.host)
                ? {
                    posts: [
                      ...st.posts,
                      {
                        host: true,
                        id: key + 0.5,
                        text: "Спасибо за приветы! Следующий вопрос уже в эфире.",
                        time: stamp(),
                      },
                    ],
                  }
                : {},
            ),
          3700,
        );
    }
  };
  const bubble = ([name, text, host, status, id, time], i) => (
    <div key={id || i} className={"bubble " + (host ? "host" : "") + (status ? " mine" : "")}>
      <b>{name.charAt(0)}</b>
      <div>
        <strong>
          {name}
          {host && name !== chatModerator ? " · Ведущие" : ""}
          <time>{time || "08:0" + i}</time>
        </strong>
        {text}
        {status && (
          <small>
            {status}
            {status === "Ошибка сети" && (
              <button disabled={paused || offline || after} onClick={() => post(id)}>
                Повторить
              </button>
            )}
          </small>
        )}
      </div>
    </div>
  );
  return (
    <div className={"panel chat " + (large ? "large" : "")}>
      {!large && (
        <div className="chatTitle">
          <div className="grow">
            <strong>Чат эфира</strong>
            {chatStatus && <span className={offline ? "off" : ""}>{chatStatus}</span>}
          </div>
          <button aria-label="Развернуть чат" onClick={() => go("chat")}>
            <Expand />
          </button>
        </div>
      )}
      <div
        className="feed"
        ref={list}
        aria-live="polite"
        onScroll={(e) => {
          let a = e.target,
            away = a.scrollHeight - a.scrollTop - a.clientHeight > 70;
          scrolled(away);
          if (!away) badge(0);
        }}
      >
        {locked ? (
          <p className="empty">Чат откроется 23&nbsp;декабря</p>
        ) : (
          <>
            {!linked && messages.map(bubble)}
            {s.posts.map((m) =>
              bubble([
                m.name || (m.host ? "Студия МТС" : [s.user.first, CITIES[s.user.city]?.[0]].filter(Boolean).join(", ")),
                m.text,
                m.host,
                m.status,
                m.id,
                m.time,
              ]),
            )}
          </>
        )}
      </div>
      {up && (
        <button className="latest" aria-label="К последним сообщениям" onClick={bottom}>
          {unread > 0 && <b>Новых сообщений · {unread}</b>}
          <ArrowDown />
        </button>
      )}
      {offline && (
        <button className="link" onClick={() => down(false)}>
          Восстановить соединение
        </button>
      )}
      {!locked &&
        !after &&
        (paused ? (
          <p className="pauseNote">
            {s.chatMode === "pause"
              ? "В чате пауза. Сообщения можно читать."
              : "Отправка временно ограничена модератором."}
          </p>
        ) : (
          <form
            className="chatForm"
            onSubmit={(e) => {
              e.preventDefault();
              post();
            }}
          >
            <input
              aria-label="Сообщение в чат"
              maxLength={300}
              placeholder="Написать в чат..."
              value={input}
              onChange={(e) => type(e.target.value)}
            />
            <Btn type="submit" aria-label="Отправить" disabled={!input.trim()}>
              <Send />
            </Btn>
          </form>
        ))}
    </div>
  );
}

function Modal({ id }) {
  const { s, leave, notice, go, home, stop, playing, after, requestClose, available } = useDemo(),
    d = ref(),
    [confirm, ask] = state(false),
    [closing, hide] = state(false);
  const isDoor = typeof id === "number",
    [tag, label, sub] = isDoor ? days[id] : labels[id],
    title = id === 7 ? "Новогодняя карта" : label,
    gate = id === "login",
    participantGate = gate && accountLogin,
    dismissible = !gate,
    air = id === "air";
  useLayoutEffect(() => {
    const el = d.current;
    el.showModal();
    el.scrollTop = 0;
    el.focus({ preventScroll: true });
    return () => el.close();
  }, []);
  effect(
    () => () => {
      if (id === 12 && playing === "fin") stop();
    },
    [playing],
  );
  function close(force = false) {
    if (!dismissible || closing) return;
    if (!force && d.current.querySelector('[data-dirty="true"]')) return ask(true);
    hide(true);
    setTimeout(leave, short() ? 1 : 190);
  }
  useLayoutEffect(() => {
    requestClose.current = () => (confirm ? ask(false) : close());
    return () => {
      requestClose.current = null;
    };
  });
  const map = {
    login: Login,
    review: Review,
    1: Quiz,
    2: Songs,
    3: Forecast,
    4: Stories,
    5: Jingle,
    6: Cards,
    7: MapGame,
    traditions: Traditions,
    mapEditor: MapDesk,
    12: End,
    profile: Profile,
    help: Help,
    gallery: Gallery,
  };
  const Body = map[id] || (isDoor ? Round : Info);
  return (
    <dialog
      aria-labelledby="modalTitle"
      ref={d}
      tabIndex={-1}
      className={
        (closing ? "closing " : "") + (gate ? "gate " : "") +
        (participantGate ? "participant-gate " : "") + (isDoor ? "activity " : "") + "modal-" + id
      }
      onCancel={(e) => {
        e.preventDefault();
        confirm ? ask(false) : close();
      }}
      onClick={(e) => {
        if (e.target === d.current && !confirm) close();
      }}
    >
      <div className="inside" inert={confirm ? true : undefined}>
        {dismissible && (
          <div className="closeAnchor">
            <button className="x" aria-label="Закрыть" onClick={() => close()}>
              <X />
            </button>
          </div>
        )}
        <div
          className={
            "banner " +
            (isDoor || gate || air ? "snow " : "solid ") +
            (air ? "airB " : "") +
            (gate ? "entry " : "") +
            (id === 6 || id === 12 ? "tall" : id === 7 ? "wide" : "")
          }
        >
          <div>
            {tag && <small>{tag}</small>}
            <h2 id="modalTitle">{title}</h2>
            {participantGate ? <p>Войди по&nbsp;рабочей почте: окошки, эфир и&nbsp;чат откроются сразу после&nbsp;входа</p> :
              sub && <p>{sub}</p>}
          </div>
          {(isDoor || gate || air) && (
            <img alt="" src={gate ? kv("mts-logo") : air ? kv("air-mic") : door(id)} />
          )}
        </div>
        <div className="content">
          {isDoor && !available(id) ? (
            <div className="stack">
              <h3>Окошко пока закрыто</h3>
              <p>
                Оно откроется{" "}
                {id <= 7
                  ? id + 15 + " декабря"
                  : id === 12
                    ? "в финале эфира"
                    : "23 декабря в " + id + ":00 МСК"}
                .
              </p>
              <Btn onClick={home}>К календарю</Btn>
            </div>
          ) : after && [1, 3, 5, 6].includes(id) && !s.done.includes(id) ? (
            <div className="stack">
              <h3>Прием завершен</h3>
              <p>Эфир закончился. Сохраненные результаты доступны в профиле.</p>
              <Btn onClick={home}>К календарю</Btn>
            </div>
          ) : (
            <Body id={id} />
          )}
        </div>
      </div>
      {notice && (
        <div role="status" className="toast">
          {notice}
        </div>
      )}
      {confirm && (
        <div className="confirm" role="alertdialog" aria-label="Несохраненные изменения">
          <div className="stack">
            <h3>Закрыть без сохранения?</h3>
            <p>Введенный текст потеряется.</p>
            <Btn autoFocus onClick={() => ask(false)}>
              Продолжить
            </Btn>
            <Btn soft onClick={() => close(true)}>
              Закрыть
            </Btn>
          </div>
        </div>
      )}
    </dialog>
  );
}
function Review() {
  const { s, go, home, phase, phaseTo, down, offline, stop, patch, visit, setJobError } = useDemo();
  const [selected, choose] = state(phase || 1);
  return (
    <div className="stack review">
      <p>
        {linked
          ? "Заявки и готовые открытки сохраняются в локальной базе. Используй тестовые данные. Письма не отправляются."
          : "Для радио и видео нужен интернет. Письма, сообщения и снимки никуда не отправляются. Данные живут до обновления страницы."}
      </p>
      <div className="row">
        <Btn
          onClick={() => {
            stop();
            loginStep = null;
            draft = { ...sample };
            go("login");
          }}
        >
          Первый вход
        </Btn>
        <Btn soft onClick={() => phaseTo(0)}>
          Все окошки
        </Btn>
      </div>
      <Line title="Этап события">
        <select value={selected} onChange={(e) => choose(+e.target.value)}>
          {range(13).map((i) => (
            <option key={i} value={i}>
              {i < 8
                ? 15 + i + " декабря · " + days[i][1]
                : i < 12
                  ? "23 декабря · " + i + ":00 · окошко №" + i
                  : i === 12
                    ? "23 декабря · открытие финала"
                    : "После эфира"}
            </option>
          ))}
        </select>
      </Line>
      <Btn onClick={() => phaseTo(selected)}>Показать этот этап</Btn>
      <h4>Открыть сразу</h4>
      <div className="jump">
        {range(12).map((n) => (
          <button
            key={n}
            onClick={() => {
              phaseTo(0, n);
            }}
          >
            <img src={door(n)} alt="" />
            {n > 7 && n < 12 ? n + "-е окно · " + n + ":00" : days[n][1]}
          </button>
        ))}
      </div>
      <div className="row">
        <Btn
          soft
          onClick={() => {
            stop();
            down(!offline);
            home();
          }}
        >
          {offline ? "Восстановить связь" : "Обрыв связи"}
        </Btn>
        <Btn
          soft
          onClick={() => {
            setJobError(true);
            phaseTo(0, 6);
          }}
        >
          Сбой открытки
        </Btn>
      </div>
      <h4>Аудиокарта и эфир</h4>
      <Btn soft onClick={() => phaseTo(8, 7)}>
        Итоговые треки №7
      </Btn>
      <Btn soft onClick={() => phaseTo(8, "traditions")}>
        Поделиться традицией
      </Btn>
      {!linked && (
        <Btn soft onClick={() => phaseTo(0, "mapEditor")}>
          Пульт редакции №7
        </Btn>
      )}
      <Line title="Состояние чата">
        <select value={s.chatMode} onChange={(e) => patch({ chatMode: e.target.value })}>
          <option value="normal">Обычная проверка</option>
          <option value="reject">Следующее сообщение отклонено</option>
          <option value="pause">Пауза модерации</option>
          <option value="block">Временное ограничение</option>
        </select>
      </Line>
      <Btn
        soft
        onClick={() => {
          phaseTo(phase >= 8 && phase <= 12 ? phase : 8, "chat");
        }}
      >
        Показать чат эфира
      </Btn>
      <button className="link" onClick={() => go("reset")}>
        Сбросить демоданные
      </button>
    </div>
  );
}
function Info({ id }) {
  const { portal, go, leave, home, after, patch, reset, stop, notify, identify } = useDemo(),
    [call, show] = state(false);
  if (linked && ["request", "greetings"].includes(id))
    return (
      <RequestForm portal={portal} air={id === "request"} Btn={Btn} Line={Line} Owner={Owner} home={home} />
    );
  if (id === "chat") return <Chat large />;
  if (id === "rules" || id === "consent")
    return (
      <div className="stack">
        <p>{id === "rules" ? "Правила акции пока не опубликованы." : "Согласие пока не опубликовано."}</p>
        <Btn onClick={leave}>Закрыть</Btn>
      </div>
    );
  if (id === "how")
    return (
      <div className="stack">
        {[
          ["Войди по рабочей почте", "Код придет на почту, пароль не нужен"],
          ["Открывай окошко каждый день", "7 дней до эфира, в каждом новое задание на пару минут"],
          [
            "Слушай эфир и пиши в чат",
            "Ведущие читают чат и передают приветы. Чтобы позвонить в радиостудию, нажми «Хочу в эфир»",
          ],
        ].map(([t, p], i) => (
          <div className="box" key={t}>
            <b>
              {i + 1}. {t}
            </b>
            <p>{p}</p>
          </div>
        ))}
        <Btn onClick={home}>Понятно</Btn>
      </div>
    );
  if (id === "air") {
    const studioPhone = process.env.STUDIO_PHONE.trim();
    const demoPhone = studioPhone === "8 800 000 00 00";
    return (
      <div className="airInfo stack">
        <p>
          Стань частью новогоднего радиоадвента МТС! Поздравляй коллег, делись историями, участвуй
          в&nbsp;интерактивах и&nbsp;заряжай всю команду праздничным настроением.
        </p>
        <div className="studioContact">
          <p>Телефон радиостудии:</p>
          {after ? (
            <strong className="studioNumber">{studioPhone}</strong>
          ) : demoPhone ? (
            <button type="button" className="studioNumber" onClick={() => show(!call)} aria-expanded={call}>
              {studioPhone}
            </button>
          ) : (
            <a className="studioNumber" href={"tel:" + studioPhone.replace(/[^\d+]/g, "")}>{studioPhone}</a>
          )}
        </div>
        {call && (
          <p className="muted" role="status">В&nbsp;макете используется демонстрационный номер.</p>
        )}
        <section>
          <h3>Как попасть в&nbsp;эфир?</h3>
          <ol>
            <li>Позвони в&nbsp;нашу радиостудию. Звонки принимаются в&nbsp;порядке очереди.</li>
            <li>
              Радиоредактор пообщается с&nbsp;тобой, расскажет об&nbsp;условиях участия и&nbsp;поможет
              подготовиться к&nbsp;выходу в&nbsp;прямой эфир.
            </li>
            <li>Дождись подключения и&nbsp;стань героем нашего новогоднего радио!</li>
          </ol>
        </section>
        <p>Желающих выйти в&nbsp;эфир может быть много, а&nbsp;время нашей программы ограничено.</p>
        <p>
          Просим отнестись с&nbsp;пониманием, если не&nbsp;получится подключить тебя к&nbsp;студии.
          Продолжай слушать эфир, участвуй в&nbsp;интерактивах и&nbsp;делись своим настроением в&nbsp;чате.
        </p>
        <p>
          Каждый голос важен, ведь именно из&nbsp;ваших историй, эмоций и&nbsp;поздравлений складывается
          наш общий праздник!
        </p>
        <p>12&nbsp;открытий. Один общий праздник.</p>
      </div>
    );
  }
  if (id === "reset" || id === "logout")
    return (
      <div className="stack">
        <p>
          {id === "reset"
            ? linked
              ? "Страница перезагрузится. Заявки в кабинете редактора останутся."
              : "Все тестовые результаты и открытки исчезнут."
            : "После выхода можно войти снова по коду из письма."}
        </p>
          <Btn
            onClick={async () => {
              if (id === "reset") return reset();
              if (accountLogin) {
                try {
                  await logoutAccount();
                } catch (e) {
                  return notify(e.message);
                }
              }
              stop();
              loginStep = null;
              loginRound = null;
              if (accountLogin) {
                draft = { first: "", last: "", email: "", company: "" };
                identify(sample);
              } else {
                draft = { ...sample };
                patch({ user: null });
              }
              go("login");
            }}
          >
          {id === "reset" ? "Сбросить и начать заново" : "Выйти"}
        </Btn>
        <Btn soft onClick={leave}>
          Отмена
        </Btn>
      </div>
    );
  return (
    <div className="stack">
      <p>В демонстрации используется вымышленный профиль. Не вводи настоящие контактные данные.</p>
      <p>
        {linked
          ? "Заявки, сообщения и готовые открытки сохраняются в локальной базе кабинета."
          : "Поля форм и фотографии обрабатываются в памяти этой страницы и очищаются при перезагрузке."}
      </p>
      <div className="box">
        Здесь откроется утвержденный документ МТС. В макете юридическое согласие не оформляется.
      </div>
      <Btn onClick={leave}>Вернуться</Btn>
    </div>
  );
}
function Help() {
  const { s } = useDemo();
  const [Support, ready] = state(null);
  const [attempt, retry] = state(0);
  const url = process.env.RADIO_SUPPORT_MODULE;
  effect(() => {
    if (!accountLogin || !url) return;
    let active = true;
    import(url).then(({ createSupport }) => {
      const View = createSupport({ h: createElement, state, ref, effect, Line, Btn, ErrorText });
      if (active) ready(() => View);
    }).catch(() => { if (active) ready(false); });
    return () => { active = false; };
  }, [attempt]);
  if (!accountLogin) return <DemoHelp />;
  if (!url || Support === false) return <div className="stack">
    <ErrorText text="Не удалось загрузить форму поддержки." />
    {url && <Btn onClick={() => { ready(null); retry(attempt + 1); }}>Попробовать ещё раз</Btn>}
  </div>;
  return Support ? <Support key={s.user?.verified ? s.user.email : "guest"} /> : <p role="status">Загружаем поддержку…</p>;
}
function DemoHelp() {
  const [sent, send] = state(false),
    { leave } = useDemo();
  return sent ? (
    <Success
      title="Обращение принято"
      text="Пример заявки № 1042. В демонстрации письмо не отправляется."
      back={leave}
      icon={<CheckCircle2 />}
    />
  ) : (
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault();
        send(true);
      }}
    >
      <Line title="Рабочая почта">
        <input type="email" required defaultValue="anna@example.org" />
      </Line>
      <Line title="Тема">
        <select>
          <option>Не приходит код</option>
          <option>Не работает эфир</option>
          <option>Ошибка задания</option>
          <option>Проблема с профилем</option>
          <option>Другое</option>
        </select>
      </Line>
      <Line title="Что случилось?">
        <textarea
          required
          maxLength={1000}
          onChange={(e) => (e.target.dataset.dirty = String(!!e.target.value))}
          placeholder="Опиши проблему"
        />
      </Line>
      <p className="muted">Демонстрационное обращение</p>
      <Btn type="submit">Отправить</Btn>
    </form>
  );
}
function Success({ title, text, back, icon, children }) {
  const { home } = useDemo();
  return (
    <div className="stack success">
      {icon}
      <h3>{title}</h3>
      <p>{text}</p>
      {children}
      <Btn onClick={back || home}>{back ? "Вернуться" : "К календарю"}</Btn>
    </div>
  );
}
function Suggest({ label, items, initial, placeholder, choose, optionLimit = 7, searchAnywhere = false }) {
  const [value, type] = state(initial || ""),
    [open, show] = state(false),
    [current, focus] = state(0);
  const query = norm(value);
  const filtered = items
    .map((it, i) => [it, i])
    .filter(([it]) => !query || value === initial ||
      (searchAnywhere ? norm(it[0]).includes(query) : norm(it[0]).startsWith(query)))
    .slice(0, optionLimit);
  if (label === "Компания" && !filtered.some(([it]) => it[0] === items.at(-1)[0]))
    filtered.push([items.at(-1), items.length - 1]);
  effect(() => {
    if (open) document.getElementById(label + current)?.scrollIntoView({ block: "nearest" });
  }, [current, open]);
  const pick = ([item, i]) => {
    type(item[0]);
    choose(i);
    show(false);
  };
  return (
    <div
      className="line suggest"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) show(false);
      }}
    >
      <span>{label}</span>
      <input
        role="combobox"
        aria-label={label}
        aria-controls={label}
        aria-expanded={open}
        aria-autocomplete="list"
        aria-activedescendant={open && filtered[current] ? label + current : undefined}
        value={value}
        autoComplete="off"
        placeholder={placeholder}
        onFocus={(e) => {
          show(true);
          focus(0);
          e.target.select();
        }}
        onClick={() => show(true)}
        onChange={(e) => {
          type(e.target.value);
          show(true);
          focus(0);
          choose(-1);
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape" && open) {
            e.preventDefault();
            e.stopPropagation();
            show(false);
          }
          if (["ArrowDown", "ArrowUp"].includes(e.key)) {
            e.preventDefault();
            show(true);
            focus(Math.max(0, Math.min(filtered.length - 1, current + (e.key === "ArrowDown" ? 1 : -1))));
          }
          if (e.key === "Enter" && open) {
            e.preventDefault();
            if (filtered[current]) pick(filtered[current]);
          }
        }}
      />
      {open && (
        <div className="choices" id={label} role="listbox" aria-label={label}>
          {filtered.length ? (
            filtered.map(([it, j], i) => (
              <button
                type="button"
                tabIndex={-1}
                id={label + i}
                role="option"
                aria-selected={current === i}
                key={j}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick([it, j])}
              >
                {it[0]} <small>{it[1] !== it[0] && it[1]}</small>
              </button>
            ))
          ) : (
            <small>Ничего не найдено</small>
          )}
        </div>
      )}
    </div>
  );
}
const defaultCompanies = [
  "МТС",
  "МТС Банк",
  "МТС Медиа",
  "МТС Диджитал",
  "МТС Линк",
  "МТС Юрент",
  "МТС Web Services",
  "Другая компания",
];
let draft = accountLogin ? { first: "", last: "", email: "", company: "", city: -1 } : { ...sample },
  loginStep = null,
  loginRound = null;
function Login() {
  const {
      go,
      identify,
      home,
      s,
      visit,
      notify,
      portal: { config },
    } = useDemo(),
    companies = linked
      ? [
          ...config.companies
            .split("\n")
            .map((x) => x.trim())
            .filter(Boolean),
          "Другая компания",
        ]
      : defaultCompanies,
    [data, edit] = state(draft),
    [code, enter] = state(loginStep ? "" : null),
    [mail, setMail] = state(null),
    [err, error] = state(""),
    [busy, lock] = state(false),
    [wait, tick] = state(loginStep ? Math.max(0, Math.ceil((loginStep - Date.now()) / 1000)) : 0);
  function update(o) {
    draft = { ...data, ...o };
    edit(draft);
    error("");
  }
  effect(() => {
    if (!wait) return;
    let t = setTimeout(() => tick(wait - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);
  const company = data.company === companies.at(-1) ? data.other : data.company;
  effect(() => {
    if (code === null || !mail?.job || mail.status !== "queued") return;
    let timer, stopped = false, tries = 0;
    function schedule() {
      timer = setTimeout(async () => {
        const reply = await mailStatus(mail.job).catch(() => null);
        if (stopped) return;
        if (reply && reply.status !== "queued") setMail(reply);
        else if (++tries < 9) schedule();
        else setMail({ status: "unknown" });
      }, Math.min(12000, 1500 * 2 ** tries) + Math.random() * 500);
    }
    schedule();
    return () => { stopped = true; clearTimeout(timer); };
  }, [mail, code === null]);
  async function requestCode() {
    lock(true);
    try {
      if (accountLogin) setMail(await sendAccountCode({ first: data.first, last: data.last, email: data.email, company, city: data.city }));
      else if (linked) await allowedEmail(data.email);
      error("");
      loginStep = Date.now() + 60000;
      tick(60);
      enter("");
      document.querySelector("dialog").scrollTop = 0;
    } catch (e) {
      error(e.message);
    } finally {
      lock(false);
    }
  }
  async function next(e) {
    e.preventDefault();
    if (busy) return;
    if (code === null) {
      if (!data.first.trim() || !data.last.trim() || !data.email.trim())
        return error("Заполни имя, фамилию и почту");
      if (!data.company || (data.company === companies.at(-1) && !data.other?.trim()))
        return error("Укажи компанию");
      if (!CITIES[data.city]) return error("Выбери город из списка");
      if (!data.terms) return error("Подтверди согласие");
      return requestCode();
    }
    lock(true);
    try {
      if (!accountLogin && code !== "123456") return error("Код не подошел. Введи 123456");
      identify(accountLogin ? await verifyAccountCode(code) : { ...data, company });
      loginStep = null;
      if (accountLogin) draft = { first: "", last: "", email: "", company: "", city: -1 };
      if (loginRound) visit(loginRound);
      else home();
      loginRound = null;
      toTop();
      setTimeout(() => notify(accountLogin ? "Почта подтверждена" : "Готово, ты вошел в демоверсию"), 140);
    } catch (e) {
      error(e.message);
    } finally {
      lock(false);
    }
  }
  return (
    <form className="stack loginForm" onSubmit={next} autoComplete="off">
      {code === null ? (
        <>
          <div className="row loginNames">
            <Line title="Имя">
              <input
                maxLength={40}
                value={data.first}
                placeholder={accountLogin ? "Ольга" : undefined}
                autoComplete={accountLogin ? "given-name" : undefined}
                onChange={(e) => update({ first: e.target.value })}
              />
            </Line>
            <Line title="Фамилия">
              <input
                maxLength={40}
                value={data.last}
                placeholder={accountLogin ? "Смирнова" : undefined}
                autoComplete={accountLogin ? "family-name" : undefined}
                onChange={(e) => update({ last: e.target.value })}
              />
            </Line>
          </div>
          <Line title="Рабочая почта">
            <input
              type="email"
              value={data.email}
              placeholder={accountLogin ? "name@mts.ru" : undefined}
              autoComplete={accountLogin ? "email" : undefined}
              onChange={(e) => update({ email: e.target.value })}
            />
            <small>{accountLogin ? "На нее мы отправим код из 6 цифр" :
              "В макете письмо не отправляется. Используй тестовый профиль."}</small>
          </Line>
          <Suggest
            label="Компания"
            placeholder={accountLogin ? "Начните вводить или выберите" : "Начни вводить название или выбери из списка"}
            initial={draft.company}
            items={companies.map((x) => [x])}
            optionLimit={accountLogin ? companies.length : undefined}
            searchAnywhere={accountLogin}
            choose={(i) => update({ company: companies[i] })}
          />
          {data.company === companies.at(-1) && (
            <Line title="Название компании">
              <input
                maxLength={120}
                value={data.other || ""}
                onChange={(e) => update({ other: e.target.value })}
              />
            </Line>
          )}
          <Suggest
            label="Город"
            placeholder="Начни вводить название города"
            initial={CITIES[data.city]?.[0] || ""}
            items={CITIES}
            choose={(i) => update({ city: i })}
          />
          <div className="terms">
            <input
              type="checkbox"
              aria-label="Согласен с условиями"
              checked={!!data.terms}
              onChange={(e) => update({ terms: e.target.checked })}
            />
            <span>
              Даю{" "}
              <DocumentLink kind="consent" className="link">
                согласие на&nbsp;обработку персональных данных
              </DocumentLink>{" "}
              и&nbsp;принимаю{" "}
              <DocumentLink kind="rules" className="link">правила акции</DocumentLink>
            </span>
          </div>
          <ErrorText text={err} />
          <Btn type="submit" disabled={busy}>Получить код</Btn>
        </>
      ) : (
        <>
          {accountLogin ? <p role="status">{mail?.status === "queued" ? "Готовим письмо с кодом входа." :
            ["failed", "expired"].includes(mail?.status) ? "Не удалось отправить письмо. Запроси код еще раз." :
            mail?.status === "unknown" ? "Проверь рабочую почту. Если письма нет, запроси код еще раз." :
            "Введи код из письма на рабочей почте"}</p> :
            <p>Письмо не&nbsp;отправляется. Для&nbsp;входа в&nbsp;демоверсию введи код&nbsp;123456.</p>}
          <Line title="Код входа">
            <input
              autoFocus
              className="code"
              inputMode="numeric"
              autoComplete={accountLogin ? "one-time-code" : undefined}
              placeholder="••••••"
              aria-invalid={Boolean(err)}
              aria-describedby={err ? "login-code-error" : undefined}
              value={code}
              onChange={(e) => {
                enter(e.target.value.replace(/\D/g, "").slice(0, 6));
                error("");
              }}
            />
          </Line>
          {!accountLogin && <button
            type="button"
            className="link"
            onClick={() => {
              enter("123456");
              error("");
            }}
          >
            Подставить демо-код 123456
          </button>}
          <ErrorText id="login-code-error" text={err} />
          <Btn type="submit" disabled={busy}>Войти</Btn>
          <div className="row">
            <button
              type="button"
              className="link"
              disabled={!!wait || busy}
              onClick={() => {
                if (accountLogin) return requestCode();
                loginStep = Date.now() + 60000;
                tick(60);
                enter("");
                notify("Демо-код 123456");
              }}
            >
              {wait ? "Повтор через " + wait + " с" : accountLogin ? "Отправить код еще раз" : "Показать демо-код"}
            </button>
            <button
              type="button"
              className="link"
              onClick={() => {
                loginStep = null;
                enter(null);
                error("");
              }}
            >
              Другая почта
            </button>
          </div>
        </>
      )}
      <small className="loginHelp">
        Не получается войти?{" "}
        <button type="button" className="link" onClick={() => go("help")}>
          Техническая поддержка
        </button>
      </small>
      {!accountLogin && <button
        type="button"
        className="link skip"
        onClick={() => {
          loginStep = null;
          if (!s.user) identify(sample);
          home();
          toTop();
        }}
      >
        Вернуться к демонстрации
      </button>}
    </form>
  );
}
function Profile() {
  const { s, go, identify } = useDemo(),
    { first, last, company, city, email } = s.user,
    [editCity, setEditCity] = state(false),
    [nextCity, setNextCity] = state(city),
    [savingCity, setSavingCity] = state(false),
    [cityError, setCityError] = state("");
  const place = CITIES[editCity ? nextCity : city];
  const region = mapRegions[mapRegionOf(place)]?.[0];
  async function saveCity() {
    setSavingCity(true);
    setCityError("");
    try {
      identify(accountLogin ? await saveAccountCity(nextCity) : { ...s.user, city: nextCity });
      setEditCity(false);
    } catch (e) {
      setCityError(e.message);
    } finally {
      setSavingCity(false);
    }
  }
  return (
    <div className="stack">
      <div className="box">
        <h3>
          {first} {last}
        </h3>
        {company && <p>{company}</p>}
        <p>{email}</p>
      </div>
      <dl className="box profileLocation">
        <div>
          <dt>Город</dt>
          <dd>
            {place?.[0] || "Не указан"}
            {!editCity && (
              <div className="profileCityAction">
                <Btn soft onClick={() => {
                  setNextCity(city);
                  setCityError("");
                  setEditCity(true);
                }}>
                  {place ? "Изменить город" : "Указать город"}
                </Btn>
              </div>
            )}
          </dd>
        </div>
        <div>
          <dt>Регион</dt>
          <dd>{region || "Не определен"}</dd>
        </div>
      </dl>
      {editCity && (
        <div className="stack">
          <Suggest
            label="Твой город"
            items={CITIES}
            initial={CITIES[city]?.[0]}
            placeholder="Начни вводить название города"
            choose={setNextCity}
          />
          <ErrorText text={cityError} />
          <div className="row">
            <Btn onClick={saveCity} disabled={savingCity || !CITIES[nextCity]}>Сохранить город</Btn>
            <Btn soft onClick={() => setEditCity(false)} disabled={savingCity}>Отмена</Btn>
          </div>
        </div>
      )}
      {s.cards.length > 0 && (
        <Btn onClick={() => go("gallery")}>
          <Picture />
          Мои открытки · {s.cards.length}
        </Btn>
      )}
      <div className="row">
        <Btn onClick={() => go("help")}>
          Поддержка
        </Btn>
        <Btn variant="alternate" onClick={() => go("logout")}>
          Выйти
        </Btn>
      </div>
    </div>
  );
}
function norm(t) {
  return t.toLowerCase().trim().replace(/ё/g, "е").replace(/\s+/g, " ");
}

function Quiz() {
  const { s, complete, notify, after } = useDemo(),
    [step, show] = state(s.quiz !== null ? 6 : -1),
    [picks, choose] = state([]),
    [busy, lock] = state(false);
  async function answer(idx) {
    if (busy) return;
    lock(true);
    let list = [...picks];
    list[step] = idx;
    choose(list);
    await sleep(210);
    lock(false);
    show(step + 1);
    if (step !== 4) return;
    const score = [0, 0, 0, 0];
    list.forEach((i) => score[i]++);
    const quiz = list
      .slice()
      .reverse()
      .find((i) => score[i] === Math.max(...score));
    await sleep(900);
    trackEvent("quiz", quiz);
    complete(1, { quiz });
    show(6);
  }
  if (step === -1)
    return (
      <div className="stack center">
        <h3>Какой ты новогодний персонаж?</h3>
        <p className="muted">Пять вопросов, которые помогут раскрыть твою новогоднюю суперсилу</p>
        <Btn onClick={() => show(0)}>Узнать, кто я</Btn>
      </div>
    );
  if (step === 6) {
    const i = s.quiz;
    const result = quizResults[i];
    async function saveResult() {
      try {
        save(await picture(1, { i }), `${result.name}.png`);
      } catch {
        notify("Не удалось сохранить открытку. Попробуй еще раз.");
      }
    }
    return (
      <div className="stack">
        <div className="quizResult">
          <img className="portrait" src={ART[result.image]} alt={result.name} />
          <div>
            <p className="muted">Твой новогодний персонаж</p>
            <h3>{result.name}</h3>
            <p>{result.description}</p>
          </div>
          <div className="quizResultDetails">
            <p className="quizResultNote">
              <strong>{quizNoteTitles[0]}</strong>
              {result.superpower}
            </p>
            <p className="quizResultNote">
              <strong>{quizNoteTitles[1]}</strong>
              {result.wish}
            </p>
          </div>
        </div>
        <div className="quizResultActions">
          <Btn onClick={saveResult}>
            <Download />
            Сохранить
          </Btn>
          {!after && (
            <Btn
              soft
              onClick={() => {
                choose([]);
                show(0);
              }}
            >
              Пройти еще раз
            </Btn>
          )}
        </div>
      </div>
    );
  }
  const total = questions.length;
  const completeQuiz = step === total;
  const percent = Math.round((step / total) * 100);
  return (
    <div className="stack">
      <div className="quizProgress">
        <div className="quizProgressHeader">
          <strong aria-live="polite">
            Вопрос {Math.min(step + 1, total)} из&nbsp;{total}
          </strong>
          {step > 0 && !completeQuiz && (
            <button type="button" className="quizBack" disabled={busy} onClick={() => show(step - 1)}>
              Назад
            </button>
          )}
        </div>
        <div
          className="quizProgressTrack"
          role="progressbar"
          aria-label="Прогресс теста"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
        >
          <div style={{ width: percent + "%" }} aria-hidden="true" />
        </div>
      </div>
      {completeQuiz ? (
        <Loader text="Узнаем твоего персонажа…" />
      ) : (
        <div key={step} className="stack swap">
          <h3>{questions[step][0]}</h3>
          {questions[step].slice(1).map((text, i) => (
            <button
              type="button"
              disabled={busy}
              key={i}
              className={"option " + (picks[step] === i ? "chosen" : "")}
              aria-pressed={picks[step] === i}
              onClick={() => answer(i)}
            >
              {text}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
function SongList({ songs }) {
  if (!songs.length) return null;
  return (
    <>
      <h4>Твои песни</h4>
      <ul className="stack songList" role="list">
        {songs.map(({ id, text, region }) => (
          <li key={id ?? text} className="box">
            <b>{text}</b> · {region}
          </li>
        ))}
      </ul>
    </>
  );
}
function Songs() {
  const { portal, s, complete, after, go } = useDemo(),
    [text, type] = state(""),
    [err, error] = state(""),
    [fieldError, setFieldError] = state(""),
    [ok, show] = state(false),
    [sending, setSending] = state(false);
  const city = CITIES[s.user.city];
  const region = trackRegions[regionOf(city)];
  const trackLimit = 100;
  const maxTracks = 3;
  const canSuggest = s.songs.length < maxTracks;
  const counter = (
    <div className="box songCounter" role="status">
      Предложено <strong>{s.songs.length} из {maxTracks}</strong> треков
    </div>
  );
  async function submit(e) {
    e.preventDefault();
    if (sending || after || !canSuggest || !region) return;
    error("");
    if (text.trim().length < 2) return setFieldError("Напиши название песни");
    if (s.songs.some((x) => norm(x.text) === norm(text))) return setFieldError("Ты уже предложил эту песню");
    setFieldError("");
    setSending(true);
    try {
      if (linked) await portal.submit("tracks", { text, cityId: s.user.city });
      else complete(2, { songs: [{ region, text: text.trim() }, ...s.songs] });
      type("");
      show(true);
    } catch (e) {
      error(e.message);
    } finally {
      setSending(false);
    }
  }
  if (ok)
    return (
      <Success
        title="Твой трек в игре!"
        text="Спасибо, что создаешь музыкальное настроение праздника. Подключайся 23 декабря — возможно, прозвучит именно твоя песня."
      >
        {counter}
        <Btn soft onClick={() => show(false)}>
          {canSuggest ? "Предложить еще" : "Твои песни"}
        </Btn>
      </Success>
    );
  return (
    <div className="stack">
      <dl className="box profileLocation">
        <div>
          <dt>Твой город</dt>
          <dd>{city?.[0] || "Не указан"}</dd>
        </div>
        <div>
          <dt>Твой регион</dt>
          <dd>{region || "Не определен"}</dd>
        </div>
      </dl>
      {counter}
      {after ? (
        <div className="box">Прием завершен</div>
      ) : canSuggest && (region ? (
        <form className="stack" onSubmit={submit}>
          <p className="muted">Напиши название песни, которую хочешь услышать в&nbsp;новогоднем эфире</p>
          <div className="songTitleField">
            <Line
              title={
                <>
                  Название песни
                  <small aria-hidden="true">{text.length} / {trackLimit}</small>
                </>
              }
            >
              <input
                aria-invalid={Boolean(fieldError)}
                aria-describedby={fieldError ? "song-title-error" : undefined}
                data-dirty={!!text}
                value={text}
                onChange={(e) => {
                  type(e.target.value);
                  setFieldError("");
                  error("");
                }}
                maxLength={trackLimit}
                placeholder="Например, Let It Snow"
              />
            </Line>
            <ErrorText id="song-title-error" text={fieldError} />
          </div>
          <ErrorText text={err} />
          <Btn type="submit" disabled={sending}>Предложить песню</Btn>
        </form>
      ) : (
        <>
          <p className="muted">Чтобы предложить песню, укажи город в&nbsp;профиле</p>
          <Btn soft onClick={() => go("profile")}>Открыть профиль</Btn>
        </>
      ))}
      <SongList songs={s.songs} />
    </div>
  );
}
function Forecast() {
  effect(() => {
    trackEvent("receiver");
  }, []);
  const { s, complete, after, notify } = useDemo();
  const [index, pick] = state(s.lastForecastStation ?? -1);
  const [needle, tune] = state(s.lastForecastStation ?? 0);
  const [busy, setBusy] = state(false);
  const viewFocus = ref();
  const tuningTimer = ref();
  const station = forecastStations[index];
  const prediction = s.forecasts[index];
  effect(() => {
    viewFocus.current?.focus({ preventScroll: true });
  }, [index, busy]);
  effect(() => () => clearTimeout(tuningTimer.current), []);
  function selectFrequency(i) {
    tune(i);
    if (i !== index) pick(-1);
  }
  function catchForecast() {
    const i = needle;
    if (tuningTimer.current || (after && !s.forecasts[i])) return;
    setBusy(true);
    tuningTimer.current = setTimeout(() => {
      tuningTimer.current = null;
      if (!after) {
        const previous = s.forecasts[s.lastForecastStation];
        const choices = predictions.filter((text) => text !== s.forecasts[i] && text !== previous);
        const text = choices[Math.floor(Math.random() * choices.length)];
        trackEvent("forecast", i);
        complete(3, { forecasts: { ...s.forecasts, [i]: text }, lastForecastStation: i });
      }
      pick(i);
      setBusy(false);
    }, short() ? 100 : 1150);
  }
  async function saveForecast() {
    try {
      save(await picture(3, { i: index, text: prediction }), "Прогноз.png");
      trackEvent("forecastSave");
    } catch {
      notify("Не удалось сохранить карточку. Попробуй еще раз.");
    }
  }
  return (
    <div className="stack">
      <div className={"receiver " + (busy ? "tuning" : "")} aria-busy={busy}>
        <div>
          <Wave />
          <strong>
            {forecastStations[needle].frequency} <small>FM</small>
          </strong>
        </div>
        <div className="scale">
          <i style={{ left: (100 * (needle + 0.5)) / forecastStations.length + "%" }} />
          {forecastStations.map(({ letter, frequency }, i) => (
            <button
              type="button"
              key={letter}
              aria-label={`${letter} · ${frequency} FM`}
              aria-pressed={i === needle}
              disabled={busy || (after && !s.forecasts[i])}
              onClick={() => selectFrequency(i)}
            >
              <small>{frequency}</small>
              {letter}
            </button>
          ))}
        </div>
        <b>На частоте BRAIN</b>
      </div>
      {busy ? (
        <Loader text="Ловим волну…" />
      ) : station && prediction ? (
        <>
          <div className="reading">
            <small>На частоте BRAIN · {station.letter} · {station.frequency} FM</small>
            <h3 ref={viewFocus} tabIndex={-1}>{station.name}</h3>
            <p>{prediction}</p>
          </div>
          <Btn onClick={saveForecast}>Сохранить предсказание</Btn>
          <Btn soft onClick={() => pick(-1)}>Настроиться на другую частоту</Btn>
        </>
      ) : (
        <Btn ref={viewFocus} disabled={after && !s.forecasts[needle]} onClick={catchForecast}>
          Поймать предсказание
        </Btn>
      )}
    </div>
  );
}
const stories = [
  [
    "Олег · Казань",
    "В ноябре мы собрали первую команду для городского забега. В следующем году бежим вдвое большим составом!",
    12,
    1,
    topics[1],
  ],
  [
    "Полина · Пермь",
    "Запомнилась командировка на Дальний Восток. Впервые встретились всей командой после двух лет видеозвонков.",
    8,
    2,
    topics[3],
  ],
];
function Stories() {
  const { portal, s, complete, patch, after, phase } = useDemo(),
    feed = linked ? s.publishedStories || [] : stories,
    [text, type] = state(""),
    [cat, pick] = state(""),
    [consent, setConsent] = state(false),
    [filter, filterBy] = state(""),
    [editing, edit] = state(-1),
    [err, error] = state(""),
    [likeError, setLikeError] = state(""),
    [liking, setLiking] = state(false),
    [sending, setSending] = state(false),
    [ok, sent] = state(false);
  const visibleStories = feed
    .map(([author, story, count, id, category, liked]) => {
      const selected = linked ? liked : s.likes.includes(id);
      return { id, author, story, category, liked: Boolean(selected), likes: count + Number(!linked && selected) };
    })
    .filter(({ category }) => !filter || category === filter)
    .sort((a, b) => b.likes - a.likes);

  async function toggleLike(id, liked) {
    if (!linked) {
      patch((old) => ({ likes: liked ? old.likes.filter((x) => x !== id) : [...old.likes, id] }));
      return;
    }
    if (liking) return;
    setLiking(true);
    setLikeError("");
    try {
      await portal.likeStory(id, !liked);
    } catch (e) {
      setLikeError(e.message);
    } finally {
      setLiking(false);
    }
  }

  async function submit(e) {
    e.preventDefault();
    if (sending) return;
    if (!cat) return error("Укажи категорию истории.");
    const problem = storyTextError(text);
    if (problem) return error(problem);
    if (linked) {
      setSending(true);
      try {
        await portal.submit("stories", { text, category: cat, consent, edit: s.stories[editing]?.id });
      } catch (e) {
        return error(e.message);
      } finally {
        setSending(false);
      }
    } else {
      const all = s.stories.slice();
      if (editing >= 0) all[editing] = { ...all[editing], text: text.trim(), cat, consent };
      else all.unshift({ text: text.trim(), cat, consent });
      complete(4, { stories: all });
    }
    type("");
    pick("");
    setConsent(false);
    edit(-1);
    error("");
    sent(true);
    document.querySelector("dialog").scrollTop = 0;
  }
  if (ok)
    return (
      <Success
        title="Твой момент стал частью нашего года!"
        text="Редактор проверит историю перед публикацией."
      >
        <Btn soft onClick={() => sent(false)}>
          Твои истории
        </Btn>
      </Success>
    );
  const canSubmit = (!publicPreview || s.user.verified) && !after && (!phase || phase >= 4);
  return (
    <div className="stack">
      {canSubmit && (s.stories.length < 3 || editing >= 0) ? (
        <form className="stack storyForm" onSubmit={submit}>
          <Line title="Категория">
            <select className="activitySelect" value={cat} onChange={(e) => {
              pick(e.target.value);
              error("");
            }}>
              <option value="" hidden disabled>Не выбрана</option>
              {topics.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </Line>
          <Line title="Какой момент 2026 года в МТС запомнился тебе больше всего?">
            <textarea
              data-dirty={!!text && text !== s.stories[editing]?.text}
              maxLength={storyMaxLength}
              placeholder={`От ${storyMinLength} до ${storyMaxLength} знаков`}
              value={text}
              onChange={(e) => {
                type(e.target.value);
                error("");
              }}
            />
            <small>{text.length} из {storyMaxLength}</small>
          </Line>
          <div className="storyOwner">
            <p className="muted">Данные из профиля</p>
            <dl>
              <div className="box">
                <dt>Имя</dt>
                <dd>{s.user.first}</dd>
              </div>
              <div className="box">
                <dt>Фамилия</dt>
                <dd>{s.user.last}</dd>
              </div>
              <div className="box">
                <dt>Город</dt>
                <dd>{CITIES[s.user.city]?.[0] || "Не указан"}</dd>
              </div>
            </dl>
          </div>
          <label className="terms storyConsent">
            <span className="termsControl">
              <input
                type="checkbox"
                aria-labelledby="story-air-label"
                aria-describedby="story-air-consent"
                checked={consent}
                onChange={(e) => setConsent(e.target.checked)}
              />
              <Check aria-hidden="true" />
            </span>
            <span>
              <b id="story-air-label">Поделиться в эфире</b>
              <small id="story-air-consent">Разрешаю озвучить мою историю в&nbsp;эфире</small>
            </span>
          </label>
          <ErrorText text={err} />
          <Btn type="submit" disabled={sending}>{editing >= 0 ? "Сохранить изменения" : "Поделиться историей"}</Btn>
          {editing >= 0 && (
            <Btn
              soft
              onClick={() => {
                type("");
                pick("");
                setConsent(false);
                edit(-1);
              }}
            >
              Отменить
            </Btn>
          )}
        </form>
      ) : after ? (
        <p>Сбор историй завершен</p>
      ) : canSubmit && (
        <p>Ты уже отправил три истории.</p>
      )}
      {!!s.stories.length && (
        <>
          <h4>Твои истории</h4>
          {s.stories.map((item, i) => (
            <div className="box" key={i}>
              <p>{item.text}</p>
              <div className="spread">
                <span className="status">{item.status || "На проверке"}</span>
                {canSubmit && (!linked || item.status === "На проверке") && (
                  <button
                    className="link"
                    onClick={() => {
                      type(item.text);
                      pick(item.cat);
                      setConsent(item.consent === true);
                      edit(i);
                      document.querySelector("dialog").scrollTop = 0;
                    }}
                  >
                    Изменить
                  </button>
                )}
              </div>
            </div>
          ))}
        </>
      )}
      <h4>Истории коллег · {feed.length}</h4>
      <div className="storyFilters" role="group" aria-label="Категории историй">
        <button type="button" aria-pressed={!filter} onClick={() => filterBy("")}>Все</button>
        {topics.map((topic) => (
          <button type="button" key={topic} aria-pressed={filter === topic} onClick={() => filterBy(topic)}>
            {topic}
          </button>
        ))}
      </div>
      <ErrorText text={likeError} />
      {visibleStories.length === 0 && (
        <p className="muted">{filter ? "В этой категории пока нет историй." : "Пока нет опубликованных историй."}</p>
      )}
      {visibleStories.map(({ id, author, story, category, likes, liked }) => (
        <div className="box storyCard" key={id}>
          {category && <small>{category}</small>}
          <p>{story}</p>
          <div className="spread">
            <small>{author}</small>
            <button
              type="button"
              disabled={liking || s.blocked}
              aria-label={`Нравится · ${author} · Оценок: ${likes}`}
              aria-pressed={liked}
              className="like"
              onClick={() => toggleLike(id, liked)}
            >
              <Heart aria-hidden="true" fill={liked ? "currentColor" : "none"} />
              {likes}
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}
function Owner() {
  let { s } = useDemo();
  const city = CITIES[s.user.city]?.[0];
  return (
    <div className="row">
      <Line title="Имя">
        <input readOnly value={s.user.first} />
      </Line>
      {city && <Line title="Город"><input readOnly value={city} /></Line>}
    </div>
  );
}
function Jingle() {
  const { s, complete, stop, notify, after } = useDemo(),
    [picks, pick] = state(s.mix || [-1, -1, -1]),
    [active, mark] = state(""),
    [file, result] = state(null),
    [busy, lock] = state(false),
    audio = ref(),
    mounted = ref(false);
  effect(() => {
    mounted.current = true;
    if (s.mix) make(false);
    return () => {
      mounted.current = false;
      stopSound();
    };
  }, []);
  effect(
    () => () => {
      if (file) URL.revokeObjectURL(file);
    },
    [file],
  );
  useLayoutEffect(() => {
    if (!file) return;
    const dialog = audio.current?.closest("dialog");
    if (dialog) dialog.scrollTop = dialog.scrollHeight;
  }, [file]);
  async function preview(k, i) {
    stop();
    mark("");
    audio.current?.pause();
    if (picks[k] !== i) result(null);
    let next = picks.slice();
    next[k] = i;
    pick(next);
    let code = k + "-" + i;
    if (code === active) return;
    mark(code);
    try {
      await sound(source(jingle[k][i]), false, () => mark(""));
    } catch {
      notify("Не удалось воспроизвести фрагмент");
      mark("");
    }
  }
  async function make(report = true) {
    lock(true);
    stop();
    audio.current?.pause();
    mark("");
    try {
      let url = await mix(picks);
      if (!mounted.current) {
        URL.revokeObjectURL(url);
        return;
      }
      result(url);
      if (report) trackEvent("jingle", picks);
      complete(5, { mix: picks });
    } catch {
      if (mounted.current) notify("Не удалось собрать джингл. Попробуй еще раз");
    } finally {
      if (mounted.current) lock(false);
    }
  }
  return (
    <div className="stack">
      <p className="muted">
        Выбери музыку, эффект и&nbsp;фразу для&nbsp;своей новогодней радиозаставки. Нажми на&nbsp;вариант, чтобы послушать.
      </p>
      {jingle.map((group, k) => (
        <div key={k}>
          <h4>
            {k + 1}. {["Музыкальный стиль", "Новогодний эффект", "Финальная фраза"][k]}
          </h4>
          <div className={"duo layer-" + k}>
            {group.map(({ label, file }, i) => (
              <button
                className={"option " + (picks[k] === i ? "chosen" : "")}
                disabled={busy || after}
                aria-pressed={picks[k] === i}
                key={file}
                onClick={() => preview(k, i)}
              >
                <span className="soundIcon">
                  {active === k + "-" + i ? <Pause /> : <Play fill="currentColor" />}
                </span>
                {label}
              </button>
            ))}
          </div>
        </div>
      ))}
      {!after && (
        <Btn disabled={busy || picks.includes(-1)} onClick={make}>
          {busy ? "Собираем…" : "Собрать джингл"}
        </Btn>
      )}
      {file && (
        <div className="stack swap">
          <b>{picks.map((v, i) => jingle[i][v].label).join(" + ")}</b>
          <audio ref={audio} aria-label="Готовый джингл" controls src={file} onPlay={stop} />
          <div className="row">
            <Btn
              onClick={() => {
                trackEvent("jingleSave");
                save(file, "Джингл.wav");
              }}
            >
              Скачать
            </Btn>
            <Btn soft onClick={() => share(file, "Джингл.wav", notify)}>
              Отправить коллегам
            </Btn>
          </div>
        </div>
      )}
    </div>
  );
}

function Gallery({ embedded = false }) {
  const { s, visit, after } = useDemo(),
    [focus, select] = state(null);
  if (focus)
    return (
      <div className="stack">
        <img className="postcard" src={focus} alt="Твоя открытка" />
        <Btn onClick={() => save(focus, "Открытка.jpg")}>
          <Download />
          Сохранить
        </Btn>
        <Btn soft onClick={() => select(null)}>
          К открыткам
        </Btn>
      </div>
    );
  return (
    <div className="stack">
      {!!s.cards.length && (
        <>
          <h4>Мои открытки · {s.cards.length} из 5</h4>
          <div className="thumbs">
            {s.cards.map((file, i) => (
              <div key={i}>
                <button aria-label={"Посмотреть открытку " + (i + 1)} onClick={() => select(file)}>
                  <img alt="" src={file} />
                </button>
                <small>{s.cardTimes[i]} МСК</small>
                <button className="link" onClick={() => save(file, "Открытка-" + (i + 1) + ".jpg")}>
                  Скачать
                </button>
              </div>
            ))}
          </div>
        </>
      )}
      {!embedded &&
        (s.job && s.job !== "Ошибка" ? (
          <Loader text={s.job} />
        ) : (
          <>
            {s.job === "Ошибка" ? (
              <ErrorText text="Не удалось сделать открытку. Попытка сохранена." />
            ) : (
              !s.cards.length && <p>Здесь появятся готовые открытки.</p>
            )}
            {!after && <Btn onClick={() => visit(6)}>Открыть окошко №6</Btn>}
          </>
        ))}
    </div>
  );
}
function Cards() {
  const { s, patch, create, jobError, home, setJobError, after } = useDemo(),
    [photo, usePhoto] = state(""),
    [bg, background] = state(0),
    [tx, title] = state(0),
    [yes, agree] = state(false),
    [err, error] = state(""),
    [count, previous] = state(s.cards.length),
    upload = ref();
  const fail = s.job === "Ошибка";
  async function load(f) {
    if (!f) return;
    if (f.size > 10485760 || !["image/jpeg", "image/png"].includes(f.type))
      return error("Выбери фото JPEG или PNG до 10 МБ");
    const url = URL.createObjectURL(f);
    try {
      const im = new Image();
      im.src = url;
      await im.decode();
      usePhoto(url);
      error("");
    } catch {
      error("Не удалось открыть снимок. Попробуй другое фото.");
    }
  }
  function make(backup = false) {
    if (!photo) return error("Добавь фотографию");
    if (!yes) return error("Подтверди использование фото в макете");
    create(photo, bg, tx, !backup && jobError);
    document.querySelector("dialog").scrollTop = 0;
  }
  if (s.job && !fail)
    return (
      <div className="stack center">
        <Loader text={s.job} />
        <p>Можешь закрыть окошко, открытка появится в профиле. Оставь вкладку открытой.</p>
        <Btn onClick={home}>К календарю</Btn>
      </div>
    );
  if (s.cards.length > count)
    return (
      <div className="stack success">
        <h3>Открытка готова!</h3>
        <img src={s.cards[0]} className="postcard" alt="Готовая открытка" />
        <Btn onClick={() => save(s.cards[0], "Открытка.jpg")}>
          <Download />
          Сохранить
        </Btn>
        <Btn
          soft
          onClick={() => {
            previous(s.cards.length);
            usePhoto("");
            agree(false);
          }}
        >
          {s.cards.length < 5 ? "Сделать еще" : "Мои открытки"}
        </Btn>
      </div>
    );
  return (
    <div className="stack">
      {s.cards.length ? (
        <Gallery embedded />
      ) : (
        <div className="spread">
          <h4>Мои открытки</h4>
          <small>Осталось 5 из 5</small>
        </div>
      )}
      {s.cards.length >= 5 || after ? (
        <p>
          {after
            ? "Создание открыток завершено."
            : "Все 5 открыток готовы. Нажми на любую, чтобы сохранить."}
        </p>
      ) : (
        <>
          {fail && (
            <div className="box stack">
              <ErrorText text="Генерация не удалась. Попытка сохранена." />
              {photo ? (
                <div className="row">
                  <Btn onClick={() => make()}>Повторить</Btn>
                  <Btn soft onClick={() => make(true)}>
                    Без ИИ
                  </Btn>
                </div>
              ) : (
                <Btn onClick={() => patch({ job: null })}>Выбрать новое фото</Btn>
              )}
            </div>
          )}
          <input
            ref={upload}
            type="file"
            accept="image/png,image/jpeg"
            hidden
            onChange={(e) => {
              load(e.target.files[0]);
              e.target.value = "";
            }}
          />
          <button
            className="upload"
            onDrop={(e) => {
              e.preventDefault();
              load(e.dataTransfer.files[0]);
            }}
            onDragOver={(e) => e.preventDefault()}
            onClick={() => upload.current.click()}
          >
            {photo ? <img src={photo} alt="Превью" /> : <Camera />}
            <div>
              <b>{photo ? "Заменить фото" : "Загрузить фото"}</b>
              <p>Один человек или компания до 7 человек. JPEG или PNG до 10 МБ</p>
            </div>
          </button>
          <button
            className="link demoPhoto"
            onClick={() => {
              usePhoto(ART["img/studio.webp"]);
              error("");
            }}
          >
            Использовать демофото
          </button>
          <h4>Фон</h4>
          <div className="trio">
            {backgrounds.map((b, i) => (
              <button key={i} aria-pressed={bg === i} onClick={() => background(i)}>
                <img src={ART["img/p13/" + b + ".webp"]} alt="" />
                {["Новогодняя частота", "Зимний лес", "Салют над городом"][i]}
              </button>
            ))}
          </div>
          <h4>Надпись</h4>
          <div className="trio texts">
            {captions.map((t, i) => (
              <button key={i} aria-pressed={tx === i} onClick={() => title(i)}>
                {t}
              </button>
            ))}
          </div>
          <label className="terms">
            <span className="termsControl">
              <input type="checkbox" checked={yes} onChange={(e) => agree(e.target.checked)} />
              <Check aria-hidden="true" />
            </span>
            Разрешаю использовать фото для открытки
          </label>
          <small>
            {linked
              ? "Демо без ИИ. Готовая открытка сохранится в локальном кабинете. Используй демофото."
              : "Демо без ИИ. Снимок остается на устройстве до перезагрузки."}
          </small>
          <ErrorText text={err} />
          <Btn disabled={!photo || !yes} onClick={() => make()}>
            Сделать открытку
          </Btn>
          <small>Осталось {5 - s.cards.length} из 5</small>
        </>
      )}
    </div>
  );
}
function MapGame() {
  return <AudioMap demo={useDemo()} Btn={Btn} Suggest={Suggest} Wave={Wave} />;
}
function Traditions() {
  return <TraditionForm demo={useDemo()} Btn={Btn} Owner={Owner} Line={Line} />;
}
function MapDesk() {
  return <MapEditor demo={useDemo()} Btn={Btn} Line={Line} />;
}
function Round({ id }) {
  const { portal, s, complete, notify, closed, home, offline, down, go } = useDemo(),
    [word, type] = state(""),
    [err, error] = state(""),
    all = s.guesses[id] || [];
  async function answer(e) {
    e.preventDefault();
    if (offline) return error("Нет связи. Ответ не принят. Текст сохранен в форме.");
    if (!word.trim()) return error("Напиши ответ");
    if (all.some((w) => norm(w.text) === norm(word))) return error("Такой ответ уже принят");
    if (linked) {
      try {
        await portal.submit("answers", { text: word, round: id });
      } catch (e) {
        return error(e.message);
      }
    } else
      complete(id, { guesses: { ...s.guesses, [id]: [{ text: word.trim(), time: stamp() }, ...all] } });
    type("");
    notify("Ответ отправлен");
  }
  return (
    <div className="stack">
      {closed(id) || all.length >= 3 ? (
        <p>{closed(id) ? "Прием ответов завершен" : "Три ответа приняты"}</p>
      ) : publicPreview && !accountLogin ? (
        <p>Прием ответов пока закрыт</p>
      ) : accountLogin && !s.user.verified ? (
        <Btn onClick={() => { loginRound = id; go("login"); }}>Войти и ответить</Btn>
      ) : (
        <form className="stack roundForm" onSubmit={answer}>
          <Line title="Твой ответ">
            <input
              data-dirty={!!word}
              value={word}
              placeholder="Твой ответ"
              maxLength={40}
              onChange={(e) => {
                type(e.target.value);
                error("");
              }}
            />
          </Line>
          <ErrorText text={err} />
          {offline && (
            <Btn
              soft
              onClick={() => {
                down(false);
                error("");
              }}
            >
              Восстановить связь
            </Btn>
          )}
          <Btn type="submit">Отправить ответ</Btn>
        </form>
      )}
      {!!all.length && (
        <>
          <h4>Твои ответы</h4>
          {all.map((w) => (
            <div className="box spread" key={w.text}>
              <b>{w.text}</b>
              <small>{w.time} МСК</small>
            </div>
          ))}
        </>
      )}
      <Watch />
    </div>
  );
}
function Watch() {
  let { home, grow, phaseTo, phase, modal } = useDemo();
  return (
    <Btn
      soft
      onClick={() => {
        if (!phase) {
          phaseTo(modal);
          return;
        }
        home();
        grow(true);
        toTop();
      }}
    >
      Смотреть эфир
    </Btn>
  );
}
function End() {
  const {
    complete,
    playing,
    stop,
    portal: { config },
  } = useDemo();
  effect(() => {
    if (playing === "fin") complete(12);
  }, [playing]);
  return (
    <div className="stack">
      {config.ending ? (
        /\.mp4($|\?)/i.test(config.ending) ? (
          <video controls playsInline src={config.ending} style={{ width: "100%" }} />
        ) : (
          <iframe
            title="Финал"
            sandbox="allow-scripts allow-presentation"
            allowFullScreen
            src={config.ending}
            style={{ width: "100%", aspectRatio: "16/9", border: 0 }}
          />
        )
      ) : (
        <FinalGreeting />
      )}
      <Watch />
    </div>
  );
}
createRoot(document.getElementById("root")).render(<App />);
