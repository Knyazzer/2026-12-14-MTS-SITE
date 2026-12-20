import { accountLogin, linked } from "./editor/participant";
import { keepPrepositions } from "./editor/shared.mjs";
import { createElement, Fragment, lazy, Suspense, useState, useRef, useEffect } from "react";
import { createMapVotes } from "./map-votes";
import {
  Play,
  Square,
  Download,
  AudioLines,
  Volume2,
} from "lucide-react";
import { sound, stopSound, save } from "./media";
import { cityPoint, mapRegionOf } from "./map-geography.mjs";

export const regions = [
  [
    "Дальний Восток",
    "Флейта, струнные и шум океана",
    "#328daa",
    [0, 2, 11],
  ],
  ["Северо-Запад", "Новогодний джаз", "#6556c3", [5, 1, 0]],
  [
    "Поволжье",
    "Гармонь и акустическая гитара",
    "#c07533",
    [6, 7, 3],
  ],
  ["Сибирь", "Зимний оркестр", "#5273ca", [2, 11, 9]],
  ["Урал", "Праздничный поп-рок", "#9955b6", [8, 4, 12]],
  [
    "Центр",
    "Русская зимняя сказка",
    "#bb528d",
    [9, 0, 10],
  ],
  [
    "Юг",
    "Танцевальные ритмы Юга",
    "#259982",
    [14, 5, 4],
  ],
  ["Москва и МО", "Электронный поп", "#f32653", [1, 8, 13]],
];
export const effects = [
  ["Звон новогодних колокольчиков", 1],
  ["Бой курантов", 2],
  ["Хруст снега", 7],
  ["Треск камина"],
  ["Новогодняя хлопушка", 3],
  ["Звон бокалов"],
  ["Смех Деда Мороза", 6],
  ["Шорох подарочной упаковки"],
  ["Новогодний салют"],
  ["Звон бубенцов"],
  ["Скрип снежных качелей или санок"],
  ["Волшебство", 5],
  ["Хруст бенгальского огня"],
  ["Новогодний обратный отсчёт"],
  ["Хоровое «С Новым годом!»"],
];
const effectURL = (i) => ART[(effects[i][1] ? "snd/e" + effects[i][1] : "map-demo/fx" + (i + 1)) + ".mp3"];
const track = (region, final) => (final ? "mix" : "base") + region;
const recording = (key) => ART["map-demo/" + key + ".mp3"];
const mapCityIds = CITIES.flatMap((city, id) => mapRegionOf(city) === null ? [] : [id]);
const mapCities = mapCityIds.map((id) => CITIES[id]);
const validMapVote = (vote) => mapRegionOf(CITIES[vote.city]) !== null;
const labelCities = [
  "Владивосток", "Санкт-Петербург", "Нижний Новгород", "Новосибирск",
  "Екатеринбург", "Тула", "Ростов-на-Дону", "Москва",
];
const labelPoints = labelCities.map((name, region) =>
  cityPoint(mapCities.find((city) => city[0] === name && mapRegionOf(city) === region)),
);
const mapStar = ART["img/map/selection.svg"];
async function loadPaths(signal) {
  const response = await fetch(ART["img/map/russia.svg"], { signal });
  if (!response.ok) throw Error("Карта недоступна");
  const svg = await response.text();
  const paths = new Map(Array.from(svg.matchAll(/<path id="([^"]+)" d="([^"]+)"/g),
    ([, id, path]) => [id, path]));
  if (!regions.every((_, i) => paths.has("zone-" + i))) throw Error("Не все регионы найдены");
  return paths;
}
export function ranking(region, votes) {
  const leaders = regions[region][3];
  return effects
    .map(([label], id) => {
      let place = leaders.indexOf(id);
      const demo = place >= 0 ? [86, 67, 51][place] + region * 2 : 8 + ((id * 17 + region * 7) % 29);
      return { id, label, count: demo + votes.filter((x) => x.region === region && x.fx === id).length };
    })
    .sort((a, b) => b.count - a.count || a.id - b.id);
}

function usePlayback({ stop, notify, mapData }) {
  const [active, mark] = useState(""),
    generation = useRef(0),
    local = useRef();
  function release() {
    generation.current++;
    stopSound();
    if (local.current) URL.revokeObjectURL(local.current);
    local.current = null;
  }
  function silence() {
    release();
    mark("");
  }
  useEffect(() => {
    window.addEventListener("pagehide", silence);
    return () => {
      window.removeEventListener("pagehide", silence);
      release();
    };
  }, []);
  async function play(key, fx = null) {
    release();
    stop();
    mark(key);
    const token = generation.current;
    const file = mapData.files[key];
    const url =
      fx !== null ? effectURL(fx) : file ? (local.current = URL.createObjectURL(file)) : recording(key);
    try {
      await sound(url, fx === null, () => mark(""));
      if (token !== generation.current) return false;
      return true;
    } catch {
      if (token !== generation.current) return false;
      silence();
      notify("Не удалось включить звук. Попробуй ещё раз");
    }
  }
  return { active, silence, play };
}

function Rating({ region, votes, totals }) {
  const [full, show] = useState(false);
  const rows = totals ? effects.map(([label], id) => ({
    id, label, count: totals.find((item) => item.region === region && item.fx === id)?.count ?? 0,
  })).sort((a, b) => b.count - a.count || a.id - b.id) : ranking(region, votes);
  if (totals && !rows[0].count) return <p className="muted">В этом регионе пока нет голосов.</p>;
  return (
    <section className="rating7">
      <div className="spread">
        <h4>
          {full ? "Рейтинг" : "Топ-3"} · {regions[region][0]}
        </h4>
        <button className="link" aria-expanded={full} onClick={() => show(!full)}>
          {full ? "Свернуть" : "Все 15"}
        </button>
      </div>
      <ol>
        {rows.slice(0, full ? 15 : 3).map(({ id, label, count }, i) => (
          <li key={id}>
            <b>{i + 1}</b>
            <span>{label}</span>
            <strong>{count}</strong>
            <i style={{ width: (100 * count) / rows[0].count + "%" }} />
          </li>
        ))}
      </ol>
      <small>{totals ? "Голосов в регионе" : "Деморейтинг · Всего голосов"} — {rows.reduce((n, x) => n + x.count, 0)}</small>
    </section>
  );
}

const mapVoteContext = { h: createElement, Fragment, useState, useRef, useEffect, accountLogin, CITIES,
  regions, effects, mapCities, mapCityIds, mapRegionOf, validMapVote, Rating };
const MapVotes = process.env.RADIO_MAP_VOTE_MODULE
  ? lazy(() => import(process.env.RADIO_MAP_VOTE_MODULE)
    .then(({ createMapVotes }) => ({ default: createMapVotes(mapVoteContext) }))
    .catch(() => ({ default: () => <p role="alert">Не удалось загрузить голосование. Обнови страницу.</p> })))
  : createMapVotes(mapVoteContext);

export function AudioMap({ demo, Btn, Line, Suggest, Wave }) {
  const [paths, setPaths] = useState(null);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    const request = new AbortController();
    setPaths(null);
    loadPaths(request.signal).then(setPaths).catch(() => {
      if (!request.signal.aborted) setPaths(false);
    });
    return () => request.abort();
  }, [attempt]);
  const [region, select] = useState(() => mapRegionOf(CITIES[demo.s.user.city]) ?? 7);
  const [votesOpen, showVotes] = useState(false), [final, version] = useState(false);
  const playback = usePlayback(demo), { active, play, silence } = playback;
  const listening = active === track(region, final);
  const [title] = regions[region];
  const pin = labelPoints[region];
  const labelOnLeft = pin[0] > 890;
  function listen(i) {
    select(i);
    return play(track(i, final));
  }
  return (
    <div className="soundscape stack">
      <div className="mapColumns">
        <section className="mapCard">
          <div className="atlas">
            {paths === null && <span role="status">Загружаем карту…</span>}
            {paths === false && <Btn onClick={() => retry((n) => n + 1)}>Загрузить карту ещё раз</Btn>}
            {paths && <svg
              viewBox="32 0 1210 739"
              role="img"
              aria-label={"Музыкальная карта. Выбран регион " + title}
            >
              <defs>
                <linearGradient id="map-zone-normal" x2="0" y2="100%">
                  <stop stopColor="#9492db" />
                  <stop offset=".52" stopColor="#8385d2" />
                  <stop offset="1" stopColor="#7675c5" />
                </linearGradient>
                <linearGradient id="map-zone-active" x2="0" y2="100%">
                  <stop stopColor="#5f61aa" />
                  <stop offset=".52" stopColor="#545aa4" />
                  <stop offset="1" stopColor="#4d5495" />
                </linearGradient>
              </defs>
              {regions.map(([name], i) => (
                <path
                  key={i}
                  d={paths.get("zone-" + i)}
                  fillRule="evenodd"
                  className={region === i ? "lit" : ""}
                  onClick={() => listen(i)}
                >
                  <title>{name}</title>
                </path>
              ))}
              <g className="mapMarker" aria-hidden="true" transform={`translate(${pin.join(" ")})`}>
                <image href={mapStar} x="-12" y="-12" width="24.068" height="23.4676" />
                <text x={labelOnLeft ? -19 : 19} y="9" textAnchor={labelOnLeft ? "end" : "start"}>
                  {title}
                </text>
              </g>
            </svg>}
          </div>
          <div className="deck7">
            <button
              className="disc7"
              aria-label={listening ? "Остановить трек" : "Слушать · " + title}
              onClick={() => (listening ? silence() : listen(region))}
            >
              {listening ? <Square fill="currentColor" /> : <Play fill="currentColor" />}
            </button>
            <div aria-live="polite" className="grow">
              <strong>{title}</strong>
            </div>
            {listening && <Wave />}
          </div>
        </section>
        <div className="regions7">
          <h4>Музыка регионов</h4>
          <div>
            {regions.map(([name, , color], i) => (
              <button key={i} onClick={() => listen(i)} aria-pressed={i === region} style={{ "--zone": color }}>
                <i />
                {name}
                {i === region && listening && <AudioLines />}
              </button>
            ))}
          </div>
          <small>
            <Volume2 />
            Нажми на регион
          </small>
        </div>
      </div>
      {(demo.live || demo.after) && <div className="spread switch7">
        <strong>Версия трека</strong>
        <div>{["Исходная", "Финальная"].map((name, index) => <button key={name}
          aria-pressed={final === Boolean(index)} onClick={() => {
            const next = Boolean(index);
            version(next);
            if (listening) play(track(region, next));
          }}>{name}</button>)}</div>
      </div>}
      <Btn soft aria-expanded={votesOpen} onClick={() => {
        if (votesOpen && active.startsWith("fx")) silence();
        showVotes(!votesOpen);
      }}>Голосование и итоги</Btn>
      {votesOpen && <Suspense fallback={<p role="status">Загружаем голосование…</p>}>
        <MapVotes demo={demo} Btn={Btn} Line={Line} Suggest={Suggest} region={region} playback={playback} />
      </Suspense>}
    </div>
  );
}

export function TraditionForm({ demo, Btn, Owner, Line }) {
  const { s, live, mapData, setMapData, offline } = demo;
  const account = s.user.email.trim().toLowerCase(),
    mine = mapData.traditions.find((t) => t.account === account);
  const [editing, edit] = useState(false),
    [text, type] = useState(mine?.text || ""),
    [err, error] = useState("");
  const locked = mine && mine.status !== "На проверке";
  if (!live) return <p>Сбор традиций проходит только во время прямого эфира 23 декабря.</p>;
  if (mine && (!editing || locked))
    return (
      <div className="stack">
        <h3>Твоя традиция</h3>
        <div className="box">
          <p>{mine.text}</p>
          <strong role="status">{keepPrepositions(mine.status)}</strong>
        </div>
        {!locked && (
          <Btn
            soft
            onClick={() => {
              type(mine.text);
              error("");
              edit(true);
            }}
          >
            Изменить
          </Btn>
        )}
        <Btn onClick={demo.home}>К эфиру</Btn>
      </div>
    );
  async function submit(e) {
    e.preventDefault();
    if (text.trim().length < 5) return error("Опиши традицию чуть подробнее");
    if (offline) return error("Нет связи. Текст сохранён в форме");
    if (linked) {
      try {
        await demo.portal.submit("traditions", { text, edit: mine?.id });
        error("");
        edit(false);
      } catch (e) {
        error(e.message);
      }
      return;
    }
    const entry = {
      account,
      name: s.user.first,
      city: CITIES[s.user.city][0],
      text: text.trim(),
      status: "На проверке",
    };
    setMapData((old) => ({
      ...old,
      traditions: [entry, ...old.traditions.filter((x) => x.account !== account)],
    }));
    edit(false);
    error("");
  }
  return (
    <form className="stack" onSubmit={submit}>
      <p>Расскажи, как вы встречаете Новый год. Ведущие прочитают выбранные истории в эфире.</p>
      <Owner />
      <Line title="Любимая новогодняя традиция">
        <textarea
          data-dirty={text !== (mine?.text || "")}
          maxLength={300}
          value={text}
          placeholder="Что вы делаете каждый Новый год?"
          onChange={(e) => {
            type(e.target.value);
            error("");
          }}
        />
        <small>{text.length} из 300</small>
      </Line>
      {err && (
        <p className="error" role="alert">
          {err}
        </p>
      )}
      <Btn type="submit">{editing ? "Сохранить изменения" : "Отправить редактору"}</Btn>
      {editing && (
        <Btn soft onClick={() => edit(false)}>
          Отменить
        </Btn>
      )}
    </form>
  );
}

function exportRows(name, rows) {
  const cell = (x) =>
    '"' +
    String(x)
      .replace(/^[\s]*[=+@-]/, (m) => "'" + m)
      .replaceAll('"', '""') +
    '"';
  const file = "\ufeff" + rows.map((row) => row.map(cell).join(";")).join("\r\n");
  save("data:text/csv;charset=utf-8," + encodeURIComponent(file), name + "-demo.csv");
}
export function MapEditor({ demo, Btn, Line }) {
  const { mapData, setMapData, notify } = demo,
    { files, traditions } = mapData,
    votes = mapData.votes.filter(validMapVote);
  const [region, select] = useState(7),
    [pending, stage] = useState({});
  const { play, silence, active } = usePlayback(demo);
  function apply(key) {
    silence();
    const file = pending[key];
    setMapData((old) => ({ ...old, files: { ...old.files, [key]: file } }));
    stage({ ...pending, [key]: null });
    notify("Запись заменена только в макете");
  }
  function moderate(account, status) {
    setMapData((old) => ({
      ...old,
      traditions: old.traditions.map((item) => (item.account === account ? { ...item, status } : item)),
    }));
  }
  return (
    <div className="stack">
      <p>
        Демопульт. Все изменения видны только в этой вкладке до перезагрузки. В рейтинг добавлены тестовые
        голоса.
      </p>
      <Line title="Регион">
        <select
          value={region}
          onChange={(e) => {
            silence();
            stage({});
            select(+e.target.value);
          }}
        >
          {regions.map(([name], i) => (
            <option value={i} key={i}>
              {name}
            </option>
          ))}
        </select>
      </Line>
      {[false, true].map((final) => {
        const key = track(region, final);
        return (
          <section className="box stack" key={key}>
            <div className="spread">
              <div>
                <h4>{final ? "Финальная версия · Эфир" : "Исходная версия · 22 декабря"}</h4>
                <small>{files[key]?.name || "Встроенная демозапись"}</small>
              </div>
              <button
                className="disc7"
                aria-label={
                  (active === key ? "Остановить" : "Послушать") +
                  (final ? " финальную версию" : " исходную версию")
                }
                onClick={() => (active === key ? silence() : play(key))}
              >
                {active === key ? <Square /> : <Play />}
              </button>
            </div>
            <input
              key={files[key]?.name || "initial"}
              type="file"
              accept=".mp3,audio/mpeg"
              aria-label={final ? "Выбрать финальный MP3" : "Выбрать исходный MP3"}
              onChange={(e) => {
                const file = e.target.files[0];
                const ok = file?.size > 0 && /\.mp3$/i.test(file.name);
                if (file && !ok) notify("Выбери непустой MP3");
                stage({ ...pending, [key]: ok ? file : null });
              }}
            />
            {pending[key] && <Btn onClick={() => apply(key)}>Применить в макете</Btn>}
            {files[key] && (
              <button
                className="link"
                onClick={() => {
                  silence();
                  setMapData((old) => ({ ...old, files: { ...old.files, [key]: null } }));
                  stage({ ...pending, [key]: null });
                }}
              >
                Вернуть демозапись
              </button>
            )}
          </section>
        );
      })}
      <Rating region={region} votes={votes} />
      <Btn
        soft
        onClick={() =>
          exportRows("region-rating", [
            ["Регион", "Место", "Звук", "Голоса", "Лидер"],
            ...regions.flatMap(([name], i) =>
              ranking(i, votes).map((x, j) => [name, j + 1, x.label, x.count, j < 3 ? "Да" : ""]),
            ),
          ])
        }
      >
        <Download />
        Рейтинг 8 регионов · CSV
      </Btn>
      <Btn
        soft
        disabled={!votes.length}
        onClick={() =>
          exportRows("votes", [
            ["Город", "Субъект", "Регион", "Звук"],
            ...votes.map((v) => [...CITIES[v.city].slice(0, 2), regions[v.region][0], effects[v.fx][0]]),
          ])
        }
      >
        <Download />
        Голоса в макете · {votes.length}
      </Btn>
      <h3>Традиции · 23 декабря</h3>
      {!traditions.length && (
        <p className="muted">Отправь традицию в сцене прямого эфира. Она появится здесь для проверки.</p>
      )}
      {traditions.map((t) => (
        <section className="box stack" key={t.account}>
          <strong>
            {t.name} · {t.city}
          </strong>
          <p>{t.text}</p>
          <Line title="Решение редактора">
            <select value={t.status} onChange={(e) => moderate(t.account, e.target.value)}>
              {["На проверке", "В эфир", "Отклонено"].map((v) => (
                <option key={v} value={v}>{keepPrepositions(v)}</option>
              ))}
            </select>
          </Line>
        </section>
      ))}
      <Btn
        disabled={!traditions.length}
        soft
        onClick={() =>
          exportRows("traditions", [
            ["Имя", "Город", "Традиция", "Статус"],
            ...traditions.map((t) => [t.name, t.city, t.text, t.status]),
          ])
        }
      >
        <Download />
        Традиции · CSV
      </Btn>
    </div>
  );
}
