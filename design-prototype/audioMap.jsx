import { linked, event as trackEvent } from "./editor/participant";
import { useState, useRef, useEffect, useLayoutEffect } from "react";
import {
  ArrowLeft,
  Play,
  Square,
  Check,
  CheckCircle2,
  Download,
  MapPin,
  AudioLines,
  Volume2,
  VolumeX,
} from "lucide-react";
import { sound, stopSound, save } from "./media";

// Region boundaries and counts illustrate the interaction pending the MTS workbook.
export const regions = [
  [
    "Дальний Восток",
    "Флейта, струнные и шум океана",
    "#328daa",
    "ck sk kh sl ka ct yv am pr mg bu",
    [0, 2, 11],
  ],
  ["Северо-Запад", "Новогодний джаз", "#6556c3", "ar nn mm ln sp ki ps vo ko ng kn", [5, 1, 0]],
  [
    "Поволжье",
    "Гармонь и акустическая гитара",
    "#c07533",
    "sa ul nz pz bk ud mr cv ob sr tt kv me pe",
    [6, 7, 3],
  ],
  ["Сибирь", "Зимний оркестр", "#5273ca", "ky om ns to ga kk tu ir ke al", [2, 11, 9]],
  ["Урал", "Праздничный поп-рок", "#9955b6", "3637 yn sv cl ty ku km", [8, 4, 12]],
  [
    "Центр",
    "Русская зимняя сказка",
    "#bb528d",
    "kt rz sm tv iv ys kg br ks lp ol vl vr bl tb tl",
    [9, 0, 10],
  ],
  [
    "Юг",
    "Танцевальные ритмы Юга",
    "#259982",
    "kc in kb no st cn kl da ro vg as kd ad ua-ks ua-dt ua-lh ua-zp ua-sc ua-kr",
    [14, 5, 4],
  ],
  ["Москва и МО", "Электронный поп", "#f32653", "2510 ms", [1, 8, 13]],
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
  ["Хоровое «С Новым годом!»"],
];
const effectURL = (i) => ART[(effects[i][1] ? "snd/e" + effects[i][1] : "map-demo/fx" + (i + 1)) + ".mp3"];
const track = (region, final) => (final ? "mix" : "base") + region;
const recording = (key) => ART["map-demo/" + key + ".mp3"];
const cities = [...CITIES, ["Минск", "Беларусь"]];
export function regionOf(city) {
  if (!city || city[0] === "Минск") return null;
  if (["Москва", "Московская область"].includes(city[1])) return 7;
  return (
    {
      Дальневосточный: 0,
      "Северо-Западный": 1,
      Приволжский: 2,
      Сибирский: 3,
      Уральский: 4,
      Центральный: 5,
      Южный: 6,
      "Северо-Кавказский": 6,
    }[city[2]] ?? null
  );
}
function point(city) {
  const rho = 2 * 6371007 * Math.sin(((90 - city[3]) * Math.PI) / 360),
    a = ((city[4] - 90) * Math.PI) / 180;
  return [
    ((rho * Math.sin(a) + 3908619.12528) * 0.0013385955 + 1184.75) / 10,
    ((rho * Math.cos(a) + 474572.303972) * 0.0013385955 + 389.82) / 10,
  ];
}
const subjects = Array.from(
  atob(ART["img/map/russia.svg"].split(",")[1]).matchAll(/<path [^>]*id="(?:ru-)?([^"]+)" d="([^"]+)"/g),
);
const shapes = regions.map(([, , , ids]) =>
  subjects
    .filter(([, id]) => ids.split(" ").includes(id))
    .map(([, , path]) => path)
    .join(""),
);
export function ranking(region, votes) {
  const leaders = regions[region][4];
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
    [enabled, enable] = useState(false),
    timer = useRef(),
    generation = useRef(0),
    local = useRef();
  function cancel() {
    clearTimeout(timer.current);
  }
  function release() {
    generation.current++;
    cancel();
    stopSound();
    if (local.current) URL.revokeObjectURL(local.current);
    local.current = null;
  }
  function silence(keepHover = false) {
    release();
    mark("");
    if (keepHover !== true) enable(false);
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
      if (fx === null) enable(true);
      return true;
    } catch {
      if (token !== generation.current) return false;
      silence();
      notify("Не удалось включить звук. Попробуй ещё раз");
    }
  }
  return {
    active,
    enabled,
    silence,
    play,
    cancel,
    hover(fn) {
      cancel();
      timer.current = setTimeout(fn, 180);
    },
  };
}

function Rating({ region, votes }) {
  const [full, show] = useState(false),
    rows = ranking(region, votes);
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
      <small>Деморейтинг · Всего голосов — {rows.reduce((n, x) => n + x.count, 0)}</small>
    </section>
  );
}

export function AudioMap({ demo, Btn, Suggest, Wave }) {
  const { s, mapData, setMapData, live, after, complete, notify, offline, home } = demo;
  const account = s.user.email.trim().toLowerCase(),
    vote = mapData.votes.find((v) => v.account === account);
  const published = live || after,
    voting = !published && !vote;
  const [city, setCity] = useState(vote?.city ?? s.user.city),
    own = regionOf(cities[city]);
  const [region, select] = useState(own ?? 7),
    [final, version] = useState(published),
    [step, stage] = useState("map"),
    [fx, choose] = useState(null),
    [heard, heardOwn] = useState(false);
  const { active, enabled, play, silence, cancel, hover } = usePlayback(demo);
  const current = track(region, final),
    listening = active === current;
  const [title, genre] = regions[region],
    pin = vote && point(cities[vote.city]);
  const pane = useRef(),
    pending = useRef(false);
  useLayoutEffect(() => {
    if (!pane.current) return;
    const dialog = pane.current.closest("dialog");
    if (!dialog?.open) return;
    dialog.scrollTop = 0;
    pane.current.focus({ preventScroll: true });
  }, [step]);
  function jump(next) {
    silence(true);
    stage(next);
  }
  async function listen(i, mix = final) {
    select(i);
    version(mix);
    const started = await play(track(i, mix));
    if (started && i === own) heardOwn(true);
  }
  function target(i) {
    return {
      onClick: () => listen(i),
      onPointerEnter: (e) => {
        if (enabled && e.pointerType === "mouse" && region !== i) hover(() => listen(i));
      },
      onPointerLeave: cancel,
    };
  }
  function submit() {
    if (!voting || pending.current || own === null || fx === null) return;
    if (offline) return notify("Нет связи. Голос не принят. Повтори отправку");
    pending.current = true;
    const entry = { account, region: own, city, fx };
    setMapData((old) =>
      old.votes.some((x) => x.account === account) ? old : { ...old, votes: [...old.votes, entry] },
    );
    trackEvent("map", [own, fx]);
    complete(7);
    select(own);
    jump("map");
  }
  function sample(i) {
    if (active === "fx" + i) silence(true);
    else play("fx" + i, i);
  }
  const chosen = fx !== null;
  const hometown = own !== null && regions[own][0];
  const place = cities[city],
    area = place && place[0] !== place[1] ? ", " + place[1] : "";
  return (
    <div className="soundscape stack" tabIndex={-1} ref={pane}>
      {step === "map" && (
        <>
          {voting ? (
            <div className="location7">
              <Suggest
                label="Твой город"
                items={cities}
                initial={place?.[0]}
                placeholder="Начни вводить город"
                choose={(i) => {
                  silence();
                  setCity(i);
                  choose(null);
                  heardOwn(false);
                  const id = regionOf(cities[i]);
                  if (id !== null) select(id);
                }}
              />
              <div className="homeRegion" aria-live="polite">
                {own !== null ? (
                  <>
                    <small>{area ? place[1] : "Твой регион"}</small>
                    <strong>
                      <MapPin />
                      {hometown}
                    </strong>
                  </>
                ) : (
                  <small>
                    {place
                      ? "Для Минска ещё уточняем регион МТС. Пока можно слушать карту."
                      : "Выбери город из списка, чтобы проголосовать"}
                  </small>
                )}
              </div>
            </div>
          ) : (
            <>
              {vote && (
                <div className="voted7" role="status">
                  <CheckCircle2 />
                  <div>
                    <strong>
                      Голос учтён · {place[0]}
                      {area}
                    </strong>
                    <p>
                      {hometown} · {effects[vote.fx][0]}
                    </p>
                  </div>
                </div>
              )}
              {published && (
                <div className="spread switch7">
                  <strong>Итоги голосования</strong>
                  <div>
                    {["Исходная", "Финальная"].map((name, i) => (
                      <button
                        key={i}
                        aria-pressed={final === !!i}
                        onClick={() => {
                          if (listening) listen(region, !!i);
                          else version(!!i);
                        }}
                      >
                        {name}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
          <div className="mapColumns">
            <section className="mapCard">
              <div className="atlas">
                <svg
                  viewBox="32 0 1210 739"
                  role="img"
                  aria-label={"Музыкальная карта. Выбран регион " + title}
                >
                  {shapes.map((d, i) => (
                    <path
                      key={i}
                      d={d}
                      fill={regions[i][2]}
                      fillRule="evenodd"
                      className={region === i ? "lit" : ""}
                      {...target(i)}
                    >
                      <title>{regions[i][0]}</title>
                    </path>
                  ))}
                  {pin && (
                    <g className="glow7" transform={"translate(" + pin.join(" ") + ")"}>
                      <circle r="31" />
                      <circle r="16" fill="#ff0032" stroke="white" strokeWidth="7" />
                    </g>
                  )}
                </svg>
                <span className="tag7">{final ? "Финальная версия" : "Исходная версия"} · Демо</span>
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
                  <small>{genre}</small>
                </div>
                {listening && <Wave />}
              </div>
            </section>
            {voting && (
              <Btn
                styleName="mapAction"
                disabled={own === null}
                onClick={() => (heard ? jump("sounds") : listen(own))}
              >
                {heard ? (
                  <>
                    <AudioLines />
                    Выбрать звук
                  </>
                ) : (
                  <>
                    <Play />
                    Послушать свой регион
                  </>
                )}
              </Btn>
            )}
            <div className="regions7">
              <h4>Музыка регионов</h4>
              <div>
                {regions.map(([name, , color], i) => (
                  <button key={i} {...target(i)} aria-pressed={i === region} style={{ "--zone": color }}>
                    <i />
                    {name}
                    {i === region && listening && <AudioLines />}
                  </button>
                ))}
              </div>
              <small>
                {enabled ? (
                  <>
                    <Volume2 />
                    Наведи курсор или нажми на регион
                  </>
                ) : (
                  <>
                    <VolumeX />
                    Нажми на регион, чтобы включить звук
                  </>
                )}
              </small>
            </div>
          </div>
          {voting ? (
            <>
              <small className="center">
                Демокарта · Города распределены по округам до сверки со справочником МТС
              </small>
            </>
          ) : (
            <>
              <Rating votes={mapData.votes} region={region} />
              <Btn soft onClick={home}>
                К календарю
              </Btn>
            </>
          )}
        </>
      )}

      {step === "sounds" && (
        <>
          <div className="spread">
            <button className="link back7" onClick={() => jump("map")}>
              <ArrowLeft />К карте
            </button>
            <strong>
              {place[0]} · {hometown}
            </strong>
          </div>
          <div>
            <h3>Какой звук добавить в трек?</h3>
            <p className="muted">Нажми ▶, чтобы послушать. Отметь один вариант.</p>
          </div>
          <div className="effects7" role="group" aria-label="15 звуков настроения">
            {effects.map(([name], i) => (
              <div key={i} className={fx === i ? "picked" : ""}>
                <button
                  className="audition7"
                  aria-label={(active === "fx" + i ? "Остановить · " : "Послушать · ") + name}
                  onClick={() => sample(i)}
                >
                  {active === "fx" + i ? <Square fill="currentColor" /> : <Play fill="currentColor" />}
                </button>
                <button
                  aria-pressed={fx === i}
                  onClick={() => {
                    choose(i);
                    if (active !== "fx" + i) sample(i);
                  }}
                >
                  {name}
                  <i>{fx === i && <Check />}</i>
                </button>
              </div>
            ))}
          </div>
          <div className="next7">
            <Btn disabled={!chosen} onClick={() => jump("confirm")}>
              Продолжить
            </Btn>
          </div>
        </>
      )}
      {step === "confirm" && (
        <>
          <button className="link back7" onClick={() => jump("sounds")}>
            <ArrowLeft />К звукам
          </button>
          <h3>Подтвердить выбор?</h3>
          <div className="box spread">
            <div className="grow">
              <small>
                {place[0]}
                {area} · {hometown}
              </small>
              <h4>{effects[fx][0]}</h4>
            </div>
            <button
              className="disc7"
              aria-label={active ? "Остановить звук" : "Послушать ещё раз"}
              onClick={() => sample(fx)}
            >
              {active ? <Square /> : <Play />}
            </button>
          </div>
          <p>У тебя один голос. После подтверждения изменить город и звук уже не получится.</p>
          <Btn onClick={submit}>Подтвердить голос</Btn>
          <Btn soft onClick={() => jump("sounds")}>
            Изменить выбор
          </Btn>
        </>
      )}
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
  if (!live) return <p>Сбор традиций проходит только во время прямого эфира 23 декабря.</p>;
  if (mine && (!editing || locked))
    return (
      <div className="stack">
        <h3>Твоя традиция</h3>
        <div className="box">
          <p>{mine.text}</p>
          <strong role="status">{mine.status}</strong>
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
        <Btn onClick={demo.home}>К эфиру</Btn>
      </div>
    );
  async function submit(e) {
    e.preventDefault();
    if (text.trim().length < 5) return error("Опиши традицию чуть подробнее");
    if (offline) return error("Нет связи. Текст сохранён в форме");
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
      <p>Расскажи, как вы встречаете Новый год. Ведущие прочитают выбранные истории в эфире.</p>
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
        <small>{text.length} из 300</small>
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
    { files, votes, traditions } = mapData;
  const [region, select] = useState(7),
    [pending, stage] = useState({});
  const { play, silence, active } = usePlayback(demo);
  function apply(key) {
    silence();
    const file = pending[key];
    setMapData((old) => ({ ...old, files: { ...old.files, [key]: file } }));
    stage({ ...pending, [key]: null });
    notify("Запись заменена только в макете");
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
        Демопульт. Все изменения видны только в этой вкладке до перезагрузки. В рейтинг добавлены тестовые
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
            {pending[key] && <Btn onClick={() => apply(key)}>Применить в макете</Btn>}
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
            ...votes.map((v) => [...cities[v.city].slice(0, 2), regions[v.region][0], effects[v.fx][0]]),
          ])
        }
      >
        <Download />
        Голоса в макете · {votes.length}
      </Btn>
      <h3>Традиции · 23 декабря</h3>
      {!traditions.length && (
        <p className="muted">Отправь традицию в сцене прямого эфира. Она появится здесь для проверки.</p>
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
                <option key={v}>{v}</option>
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
