import { Fragment, useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronRight, Mail, Search } from "lucide-react";
import { formatTime, MailPageControls, MailRequest, MailStatus, useReport } from "./mail-panel";

const filters = [
  ["all", "Все"], ["pending", "Ожидают подтверждения"], ["problem", "С проблемой"], ["sending", "В обработке"],
];
const source = { invite: "Вручную", archived: "—" };
const retryable = new Set(["failed", "expired", "rejected", "hard_bounced", "link_expired", "login_failed"]);

function RegistrationHistory({ row, api, onSessionExpired, refresh, fillEmail }) {
  const [page, setPage] = useState(1);
  const route = "registration-history?" + new URLSearchParams({ email: row.email, page });
  const { data, error } = useReport(api, route, onSessionExpired, refresh);
  if (error) return <p role="alert">{error}</p>;
  if (!data) return <p role="status">Загружаем историю…</p>;
  if (data.registered) return <p role="status">Аккаунт зарегистрирован</p>;
  const latest = data.requests.find(record => record.id === row.id) ?? data.requests[0];
  const earlier = data.requests.filter(record => record !== latest);
  return <div className="registrationHistory stack">
    {latest && <MailRequest registration record={latest} activeExpires={data.activeExpires}
      currentStatus={latest.id === row.id ? row.status : undefined} />}
    {!data.requests.length && <p>История заявок по этому адресу пока пуста.</p>}
    {retryable.has(row.status) && <button className="registrationRetry" type="button" onClick={() => fillEmail(row.email)}>
      Подставить адрес для отправки
    </button>}
    {earlier.length > 0 && <div className="registrationPrevious">
      <h3>Предыдущие попытки</h3>
      {earlier.map(record => <details key={record.id}>
        <summary>{formatTime(record.created)} МСК · {source[record.operation] || "С сайта"}</summary>
        <MailRequest record={record} registration />
      </details>)}
    </div>}
    <MailPageControls data={data} onPage={setPage} />
  </div>;
}

export function Registrations({ api, onSessionExpired }) {
  const [email, setEmail] = useState("");
  const [sending, setSending] = useState(false);
  const [sendError, failSend] = useState("");
  const [notice, setNotice] = useState("");
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("all");
  const [page, setPage] = useState(1);
  const [expanded, select] = useState("");
  const [refresh, reload] = useState(0);
  const [q, setQ] = useState("");
  const input = useRef(null), inFlight = useRef(false);
  const route = "registration-requests?" + new URLSearchParams({ q, status: filter, page });
  const { data, error, loading } = useReport(api, route, onSessionExpired, refresh);

  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") reload(value => value + 1);
    }, 15_000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    const id = setTimeout(() => {
      setPage(1);
      setQ(search.trim());
    }, 220);
    return () => clearTimeout(id);
  }, [search]);

  function fillEmail(value) {
    setEmail(value);
    failSend("");
    input.current.focus();
  }
  async function sendInvitation(event) {
    event.preventDefault();
    if (inFlight.current) return;
    inFlight.current = true;
    setSending(true);
    failSend("");
    setNotice("");
    const recipient = email.trim().toLowerCase();
    try {
      await api("account-invite", { email: recipient });
      setEmail("");
      setSearch("");
      setQ("");
      setFilter("all");
      setPage(1);
      select(recipient);
      setNotice("Письмо с подтверждением для " + recipient + " поставлено в очередь.");
    } catch (problem) {
      if (problem.status === 401) onSessionExpired();
      else failSend(problem.status ? problem.message : "Проверьте заявки перед повторной отправкой.");
    } finally {
      reload(value => value + 1);
      setSending(false);
      inFlight.current = false;
    }
  }
  return <div className="stack registrationContent">
    <section className="paper registrationSend" aria-labelledby="registration-send-title">
      <div>
        <h2 id="registration-send-title">Ручная регистрация</h2>
        <p>Отправьте участнику письмо с кнопкой подтверждения почты.</p>
      </div>
      <form className="registrationSendForm" onSubmit={sendInvitation} aria-busy={sending}>
        <label>Рабочая почта
          <input ref={input} type="email" placeholder="name@company.ru" value={email} required maxLength={160}
            disabled={sending} onChange={(event) => { setEmail(event.target.value); failSend(""); }}
            aria-invalid={Boolean(sendError)} aria-describedby={sendError ? "registration-send-error" : undefined} />
        </label>
        <button className="primary" disabled={sending}><Mail aria-hidden="true" />
          {sending ? "Ставим в очередь…" : "Отправить письмо"}
        </button>
        {sendError && <p id="registration-send-error" role="alert">{sendError}</p>}
      </form>
      {notice && <p className="registrationNotice" role="status">{notice}</p>}
    </section>
    <div className="registrationToolbar">
      <div className="registrationFilters" role="group" aria-label="Фильтр по статусу">
        {filters.map(([key, label]) => <button key={key} type="button" aria-pressed={filter === key}
          onClick={() => { setFilter(key); setPage(1); select(""); }}>{label}</button>)}
      </div>
      <label className="registrationSearch">
        <Search aria-hidden="true" />
        <input type="search" aria-label="Поиск по почте" placeholder="Поиск по почте" value={search} maxLength={160}
          onChange={event => setSearch(event.target.value)} />
      </label>
    </div>
    {error && <div className="between">
      <p role="alert">{error}</p>
      <button onClick={() => reload(value => value + 1)} disabled={loading}>Повторить</button>
    </div>}
    {loading && !data && !error && <p role="status">Загружаем заявки…</p>}
    {data && <div className="paper registrationTableFrame">
      <table className="registrationTable" aria-label="Заявки на регистрацию">
        <thead><tr>
          <th scope="col">Почта</th><th scope="col">Статус</th><th scope="col" className="registrationWide">Источник</th>
          <th scope="col" className="registrationWide">Обновлено, МСК</th>
        </tr></thead>
        <tbody>
          {data.addresses.map(row => {
            const { email: address, id, operation, status, updated } = row;
            const selected = expanded === address;
            const detailsId = "registration-history-" + id;
            const domainAt = address.indexOf("@");
            const origin = source[operation] || "С сайта";
            return <Fragment key={address}>
              <tr className="registrationRow" data-selected={selected}>
                <th scope="row"><button className="registrationAddress" type="button" aria-label={address}
                  aria-expanded={selected} aria-controls={detailsId} onClick={() => select(selected ? "" : address)}>
                  {selected ? <ChevronDown aria-hidden="true" /> : <ChevronRight aria-hidden="true" />}
                  <span>{address.slice(0, domainAt)}<wbr />{address.slice(domainAt)}
                    <small className="registrationMobileMeta">{origin} · {formatTime(updated)}</small>
                  </span>
                </button></th>
                <td><MailStatus status={status} withIcon /></td>
                <td className="registrationWide">{origin}</td>
                <td className="registrationWide registrationUpdated">
                  <time dateTime={new Date(Number(updated)).toISOString()}>{formatTime(updated)}</time>
                </td>
              </tr>
              <tr hidden={!selected} id={detailsId}>
                <td className="registrationDetailCell" colSpan={4}>
                  {selected && <RegistrationHistory row={row} api={api} onSessionExpired={onSessionExpired}
                    refresh={refresh} fillEmail={fillEmail} />}
                </td>
              </tr>
            </Fragment>;
          })}
          {!data.addresses.length && <tr><td className="registrationEmpty" colSpan={4}>Подходящих заявок нет.</td></tr>}
        </tbody>
      </table>
    </div>}
    {data && <div className="between">
      <small>Адресов · {data.total.toLocaleString("ru-RU")}</small>
      <MailPageControls data={data} onPage={next => { setPage(next); select(""); }} />
    </div>}
  </div>;
}
