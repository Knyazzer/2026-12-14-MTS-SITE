export function createMapVotes({ h, Fragment, useState, useRef, useEffect, accountLogin, CITIES, regions, effects,
  mapCities, mapCityIds, mapRegionOf, validMapVote, Rating }) {
  return function MapVotes({ demo, Btn, Line, Suggest, region, playback }) {
    const { s, mapData, setMapData, live, after, complete, offline, portal } = demo;
    const { active, play, silence } = playback;
    const [city, setCity] = useState(s.user.city), [fx, choose] = useState(null);
    const [confirmed, confirm] = useState(null), [busy, setBusy] = useState(false);
    const [confirming, ask] = useState(false), [error, fail] = useState("");
    const [totals, setTotals] = useState(null), [totalsError, failTotals] = useState(false);
    const [attempt, retry] = useState(0), pending = useRef(false);
    const account = s.user.email.trim().toLowerCase();
    const votes = mapData.votes.filter(validMapVote);
    const vote = confirmed ?? votes.find(item => item.account === account);
    const own = mapRegionOf(CITIES[city]);
    const voting = !live && !after && !vote;

    useEffect(() => {
      if (!accountLogin || voting) return;
      const request = new AbortController();
      failTotals(false);
      fetch("/local/map-results", { cache: "no-store", signal: AbortSignal.any([request.signal, AbortSignal.timeout(6000)]) })
        .then(async response => {
          if (!response.ok) throw Error();
          const { totals } = await response.json();
          if (!Array.isArray(totals)) throw Error();
          if (!request.signal.aborted) setTotals(totals);
        }).catch(() => { if (!request.signal.aborted) failTotals(true); });
      return () => request.abort();
    }, [voting, attempt]);

    async function submit(event) {
      event.preventDefault();
      if (!voting || own === null || fx === null || pending.current) return;
      if (!confirming) { silence(); ask(true); return; }
      if (offline) return fail("Нет связи. Проверь подключение и повтори отправку.");
      pending.current = true;
      setBusy(true);
      fail("");
      try {
        const saved = accountLogin ? await portal.voteMap(city, fx) : { city, region: own, fx };
        if (!accountLogin) setMapData(old => ({ ...old, votes: [...old.votes, { ...saved, account }] }));
        confirm(saved);
        complete(7);
      } catch (error) {
        fail(error.message || "Не удалось сохранить голос. Попробуй ещё раз.");
      } finally {
        pending.current = false;
        setBusy(false);
      }
    }

    if (!voting) return <section className="stack">
      {vote && <div className="voted7" role="status"><div>
        <strong>Голос учтён · {CITIES[vote.city]?.[0]}</strong>
        <p>{regions[vote.region]?.[0]} · {effects[vote.fx]?.[0]}</p>
      </div></div>}
      {totalsError ? <p role="alert">Не удалось загрузить итоги. <button className="link" onClick={() => retry(n => n + 1)}>Повторить</button></p>
        : accountLogin && !totals ? <p role="status">Загружаем голоса…</p> : <Rating region={region} votes={votes} totals={totals} />}
    </section>;

    const previewing = fx !== null && active === "fx" + fx;
    return <form className="stack" onSubmit={submit}>
      {confirming ? <>
        <p><b>{CITIES[city]?.[0]} · {effects[fx]?.[0]}</b></p>
        <p>У тебя один голос. После подтверждения изменить город и звук уже не получится.</p>
        <Btn type="submit" disabled={busy}>{busy ? "Сохраняем голос…" : "Подтвердить голос"}</Btn>
        <Btn soft type="button" disabled={busy} onClick={() => ask(false)}>Изменить выбор</Btn>
      </> : <>
        <Suggest label="Твой город" items={mapCities} initial={own === null ? "" : CITIES[city][0]}
          placeholder="Начни вводить город" choose={index => { setCity(mapCityIds[index]); fail(""); }} />
        <Line title="Какой звук добавить в трек?">
          <select value={fx ?? ""} onChange={event => {
            if (previewing) silence();
            choose(event.target.value === "" ? null : Number(event.target.value));
          }}>
            <option value="">Выбрать звук</option>
            {effects.map(([title], index) => <option key={index} value={index}>{title}</option>)}
          </select>
        </Line>
        {fx !== null && <Btn soft type="button" onClick={() => previewing ? silence() : play("fx" + fx, fx)}>
          {previewing ? "Остановить звук" : "Послушать звук"}
        </Btn>}
        <Btn type="submit" disabled={own === null || fx === null}>Продолжить</Btn>
      </>}
      {error && <p role="alert">{error}</p>}
    </form>;
  };
}
