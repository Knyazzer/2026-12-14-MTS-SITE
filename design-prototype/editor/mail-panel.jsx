import { Fragment, useEffect, useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";

const templates = {
  register: "Подтверждение почты", recovery: "Восстановление доступа",
  changed: "Смена пароля", legacy: "Код входа",
};
const timestamp = new Intl.DateTimeFormat("ru-RU", {
  day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", timeZone: "Europe/Moscow",
});
const formatTime = (value) => timestamp.format(Number(value));
const labels = {
  no_history: "Истории писем пока нет", no_message: "Письмо не сформировано",
  rejected: "Ошибка запроса", queued: "В очереди", sending: "Передаём провайдеру",
  accepted: "Принято UniSender", sent: "Отправлено UniSender",
  delivered: "Принято почтовым сервером", soft_bounced: "Доставка задерживается",
  hard_bounced: "Доставка отклонена", failed: "Ошибка отправки", expired: "Срок отправки истёк",
};
const problems = new Set(["rejected", "soft_bounced", "hard_bounced", "failed", "expired"]);
const reasons = {
  AUTH_ADDRESS_NOT_ALLOWED: "Адрес вне списка разрешённых", EMAIL_ALREADY_REGISTERED: "Аккаунт уже зарегистрирован",
  AUTH_REGISTRATION_PENDING: "У участника уже есть действующая ссылка подтверждения",
  AUTH_MAIL_RATE_LIMITED: "Слишком частые запросы", MAIL_QUEUE_FULL: "Очередь писем заполнена",
  NOTICE_UNAVAILABLE: "Не удалось поставить уведомление в очередь", validation: "Данные формы не прошли проверку",
  access_denied: "Запрос отклонён", conflict: "Конфликт данных", rate_limit: "Слишком частые запросы",
  service_error: "Ошибка сервиса", retry: "Запланирована повторная отправка", replaced: "Письмо заменено новым",
  timeout: "Истёк срок задания", unconfirmed: "Квитанция отправки не получена",
  permanent_unavailable: "Адрес недоступен", temporary_unavailable: "Адрес временно недоступен",
  unsubscribed: "Получатель отписан", invalid: "Некорректный адрес", complained: "Жалоба на спам",
  blocked: "Адрес заблокирован провайдером", recipient_rejected: "Провайдер отклонил получателя",
  err_user_unknown: "Почтовый сервер не нашёл адрес",
  err_mailbox_full: "Почтовый ящик переполнен", err_spam_rejected: "Письмо отклонено антиспамом",
};

function useReport(api, route, onSessionExpired, refresh = 0) {
  const [result, setResult] = useState(null);
  useEffect(() => {
    if (!route) return;
    let active = true;
    api(route).then(data => {
      if (active) setResult({ route, refresh, data });
    }).catch(error => {
      if (!active) return;
      if (error.status === 401) onSessionExpired();
      else setResult({ route, refresh, error: error.status ? error.message : "Не удалось загрузить журнал. Попробуйте ещё раз." });
    });
    return () => { active = false; };
  }, [api, route, onSessionExpired, refresh]);
  return result?.route === route ? { ...result, loading: result.refresh !== refresh } : { loading: Boolean(route) };
}

function Status({ status }) {
  const tone = status === "delivered" ? "success" : problems.has(status) ? "problem" :
    status === "no_history" || status === "no_message" ? "neutral" : "pending";
  return <span className="mailBadge" data-tone={tone}>{labels[status] || status}</span>;
}

function PageControls({ data, onPage }) {
  if (data.pages <= 1) return null;
  return <div className="pager">
    <button disabled={data.page <= 1} onClick={() => onPage(data.page - 1)}>Назад</button>
    <span>{data.page} из {data.pages}</span>
    <button disabled={data.page >= data.pages} onClick={() => onPage(data.page + 1)}>Далее</button>
  </div>;
}

function MailRequest({ record }) {
  const { job, timeline, operation, status, created } = record;
  const actionTitle = { invite: "Письмо для регистрации", resend: "Повтор подтверждения почты" }[operation];
  const knownRequest = operation !== "archived";
  const events = [];
  if (knownRequest) events.push({ at: created, label: "Запрос получен сайтом" });
  if (job?.created) events.push({ at: job.created, label: "Задание добавлено в очередь" });
  if (timeline.length) {
    for (const step of timeline) {
      const label = step.source === "worker" && step.status === "sent" ? labels.accepted :
        step.source === "worker" && step.status === "queued" ? "Назначена повторная отправка" :
        labels[step.status] || step.status;
      events.push({ at: step.at, label, reason: reasons[step.reason], attempt: step.attempt, smtp: step.smtp });
    }
  }
  if (job?.finished_at && !timeline.some(step => step.source === "worker")) {
    events.push({ at: job.finished_at, label: labels[job.state === "sent" ? "accepted" : job.state],
      reason: reasons[job.provider_reason || job.reason] });
  }
  if (job?.provider_at && !timeline.some(step => step.source === "provider" && step.status === job.provider_status))
    events.push({ at: job.provider_at, label: labels[job.provider_status] });
  if (!job) events.push({ at: created, label: labels[status], reason: reasons[record.reason] });
  events.sort((a, b) => Math.max(a.at, created) - Math.max(b.at, created));

  const requestId = job?.request_id || (knownRequest ? record.id : null);
  return <article className="mailRequest stack">
    <div className="mailRequestHead">
      <strong>{actionTitle || templates[record.template] || "Письмо"}</strong>
      <Status status={status} />
    </div>
    <ol className="mailTimeline">
      {events.map((event, index) => <li key={index}>
        <time>{formatTime(Number(event.at))} МСК</time>
        <div>
          <strong>{event.label}</strong>
          {event.reason && <small>{event.reason}</small>}
          {event.attempt > 0 && <small>Попытка {event.attempt}</small>}
        </div>
      </li>)}
    </ol>
    <details className="mailTechnical">
      <summary>Идентификаторы и ответы</summary>
      <dl>
        {requestId && <><dt>Запрос сайта</dt><dd><code>{requestId}</code></dd></>}
        {record.http_status && <><dt>Ответ сайта</dt><dd>HTTP {record.http_status}</dd></>}
        {job?.id && <><dt>Задание</dt><dd><code>{job.id}</code></dd></>}
        {job?.provider_job_id && <><dt>UniSender Job ID</dt><dd><code>{job.provider_job_id}</code></dd></>}
        {job?.provider_http && <><dt>Ответ UniSender API</dt><dd>HTTP {job.provider_http}
          {job.provider_code !== null ? ` · код ${job.provider_code}` : ""}</dd></>}
        {job?.recipient_smtp_code && <><dt>Код SMTP</dt><dd>{job.recipient_smtp_code}</dd></>}
        {events.some(event => event.smtp) && <><dt>Коды доставки</dt>
          <dd>{events.filter(event => event.smtp).map(event => `${event.label} · ${event.smtp}`).join(", ")}</dd></>}
        {(record.reason || job?.provider_reason || job?.reason) && <><dt>Код причины</dt>
          <dd><code>{record.reason || job?.provider_reason || job?.reason}</code></dd></>}
      </dl>
    </details>
  </article>;
}

function AddressHistory({ email, api, onSessionExpired, refresh }) {
  const [page, setPage] = useState(1);
  const route = "mail-address?" + new URLSearchParams({ email, page });
  const { data, error } = useReport(api, route, onSessionExpired, refresh);
  if (error) return <p role="alert">{error}</p>;
  if (!data) return <p role="status">Загружаем историю…</p>;
  return <div className="mailAddressHistory stack">
    {data.registered && <small>Аккаунт зарегистрирован{data.registeredAt ? ` · ${formatTime(Number(data.registeredAt))} МСК` : ""}</small>}
    {data.requests.length ? data.requests.map(record =>
      <MailRequest key={record.id} record={record} />)
      : <p>Сохранённых запросов на письма по этому адресу пока нет.</p>}
    <PageControls data={data} onPage={setPage} />
  </div>;
}

function MailLookup({ api, onSessionExpired }) {
  const [id, setId] = useState("");
  const [lookup, setLookup] = useState("");
  const [refresh, reload] = useState(0);
  const { data, error } = useReport(api, lookup ? "mail?" + new URLSearchParams({ id: lookup }) : null,
    onSessionExpired, refresh);
  return <details className="paper mailLookup">
    <summary>Поиск письма по идентификатору</summary>
    <form className="mailSearch" onSubmit={event => {
      event.preventDefault();
      setLookup(id.trim());
      reload(n => n + 1);
    }}>
      <label>Идентификатор письма или запроса
        <input type="search" value={id} maxLength={64} onChange={event => setId(event.target.value)} />
      </label>
      <button disabled={!id.trim()}>Найти письмо</button>
    </form>
    {error && <p role="alert">{error}</p>}
    {lookup && !data && !error && <p role="status">Ищем письмо…</p>}
    {data && !data.jobs.length && <p>Письмо по этому идентификатору не найдено.</p>}
    {data?.jobs.map(job => <MailRequest key={job.id} record={{ operation: "archived", job,
      template: job.template, created: job.created, timeline: [],
      status: job.provider_status || (job.state === "sent" ? "accepted" : job.state) }} />)}
  </details>;
}

export function MailPanel({ api, onSessionExpired }) {
  const [search, setSearch] = useState("");
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("all");
  const [sort, setSort] = useState("recent");
  const [page, setPage] = useState(1);
  const [selected, select] = useState("");
  const [refresh, reload] = useState(0);
  const route = "mail-addresses?" + new URLSearchParams({ q, status, sort, page });
  const { data, error, loading } = useReport(api, route, onSessionExpired, refresh);

  function changePage(next) {
    select("");
    setPage(next);
  }

  return <section className="stack mailPanel">
    <div className="between">
      <h1>Почта</h1>
      <button disabled={loading} onClick={() => reload(n => n + 1)}>Обновить</button>
    </div>
    {data?.managed === false ? <p>История почты доступна при работе с PostgreSQL.</p> : <>
      <form className="paper mailSearch" role="search" onSubmit={event => {
        event.preventDefault();
        changePage(1);
        setQ(search.trim());
      }}>
        <label>Адрес почты
          <input type="search" value={search} maxLength={160} onChange={event => {
            setSearch(event.target.value);
            if (!event.target.value) { changePage(1); setQ(""); }
          }} />
        </label>
        <button className="primary">Найти адрес</button>
        <label>Статус
          <select value={status} onChange={event => { changePage(1); setStatus(event.target.value); }}>
            <option value="all">Все</option><option value="success">Успешно</option>
            <option value="problem">Проблема</option><option value="pending">В работе</option>
            <option value="none">Без отправок</option>
          </select>
        </label>
        <label>Сортировка
          <select value={sort} onChange={event => { changePage(1); setSort(event.target.value); }}>
            <option value="recent">Сначала новые</option><option value="email">По адресу</option>
            <option value="status">Сначала с проблемой</option>
          </select>
        </label>
      </form>
      {error && <p role="alert">{error}</p>}
      {loading && <p role="status">{data ? "Обновляем статусы…" : "Загружаем адреса…"}</p>}
      {data && !data.deliveryTracking && <p className="hint">Для итоговых статусов доставки подключите вебхук UniSender.</p>}
      {data?.addresses.length > 0 && <div className="paper mailTableFrame">
        <table className="mailTable" aria-label="Статусы почтовых адресов">
          <thead><tr><th scope="col">Почта</th><th scope="col">Статус</th></tr></thead>
          <tbody>{data.addresses.map(({ email, status }, index) => {
            const expanded = selected === email;
            const detailsId = "mail-address-" + index;
            return <Fragment key={email}>
              <tr>
                <th scope="row"><button className="mailAddressButton" aria-expanded={expanded}
                  aria-controls={detailsId} onClick={() => select(expanded ? "" : email)}>
                  {expanded ? <ChevronDown aria-hidden="true" /> : <ChevronRight aria-hidden="true" />}
                  <span>{email}</span>
                </button></th>
                <td><Status status={status} /></td>
              </tr>
              <tr id={detailsId} hidden={!expanded}>
                <td colSpan={2}>{expanded && <AddressHistory email={email} api={api} onSessionExpired={onSessionExpired}
                  refresh={refresh} />}</td>
              </tr>
            </Fragment>;
          })}</tbody>
        </table>
      </div>}
      {data && (data.total > 0 ? <div className="between mailPages">
        <small>Адресов {data.total.toLocaleString("ru-RU")}</small>
        <PageControls data={data} onPage={changePage} />
      </div> : <p>Адреса по заданным условиям не найдены.</p>)}
      <MailLookup api={api} onSessionExpired={onSessionExpired} />
    </>}
  </section>;
}
