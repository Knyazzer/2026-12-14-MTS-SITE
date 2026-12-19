import { useCallback, useEffect, useRef, useState } from "react";
import { adminPreviewPath } from "./shared.mjs";

const signInUrl = "https://auth.openai.com/codex/device";

export function CardGenerationSettings({ api, onSessionExpired }) {
  const [settings, showSettings] = useState(null);
  const [unavailable, setUnavailable] = useState(false);

  useEffect(() => {
    let active = true;
    api("card-generation").then((value) => {
      if (active) showSettings(value);
    }).catch((error) => {
      if (!active) return;
      if (error.status === 401) onSessionExpired();
      else setUnavailable(true);
    });
    return () => { active = false; };
  }, [api, onSessionExpired]);

  return (
    <section className="paper stack cardSettings" aria-labelledby="card-settings-title">
      <h2 id="card-settings-title">Генерация открыток</h2>
      {settings ? (
        <>
          <dl className="cardSettingsDetails">
            <div>
              <dt>Приём заявок от участников</dt>
              <dd>{settings.enabled ? "Включён" : "Выключен"}</dd>
            </div>
            <div>
              <dt>Лимит кампании</dt>
              <dd>{settings.limit ? settings.limit.toLocaleString("ru-RU") : "Не задан"}</dd>
            </div>
          </dl>
          {settings.adminEnabled && <a className="link" href={adminPreviewPath + "?door=6"}>Проверить генерацию в окошке №6</a>}
        </>
      ) : <p role="status">{unavailable ? "Не удалось получить состояние генерации." : "Проверяем состояние генерации…"}</p>}
      <CardAccount api={api} onSessionExpired={onSessionExpired} />
    </section>
  );
}

function CardAccount({ api, onSessionExpired }) {
  const [account, show] = useState(null);
  const [error, fail] = useState("");
  const [busy, setBusy] = useState(false);
  const [copied, markCopied] = useState(false);
  const revision = useRef(0);
  const pendingRequest = useRef(false);

  const load = useCallback(async (action) => {
    if (pendingRequest.current && !action) return;
    const request = ++revision.current;
    pendingRequest.current = true;
    if (action) {
      setBusy(true);
      markCopied(false);
    }
    try {
      const state = await api("card-account", action ? { action } : undefined);
      if (request === revision.current) {
        show(state);
        fail("");
      }
    } catch (failure) {
      if (request !== revision.current) return;
      if (failure.status === 401) onSessionExpired();
      else fail(failure.message || "Не удалось получить состояние подключения.");
    } finally {
      if (request === revision.current) {
        pendingRequest.current = false;
        if (action) setBusy(false);
      }
    }
  }, [api, onSessionExpired]);

  useEffect(() => {
    load();
    return () => {
      revision.current++;
      pendingRequest.current = false;
    };
  }, [load]);
  const waiting = ["starting", "waiting"].includes(account?.pending?.state);
  useEffect(() => {
    if (!waiting || busy) return;
    const refresh = () => { if (!document.hidden) load(); };
    const timer = setInterval(refresh, 3000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [waiting, busy, load]);
  if (account?.enabled === false || (!account && !error)) return null;
  const pending = account?.pending;
  const active = account?.active;

  return (
    <section className="stack cardAccount" aria-labelledby="card-account-title">
      <h3 id="card-account-title">ChatGPT для открыток</h3>
      {account && (
        <p role="status">{active ? <>Подключён <strong>{active.email}</strong>{active.planType && " · " + active.planType}</>
          : "Аккаунт пока не подключён."}</p>
      )}
      {error && <p role="alert">{error}</p>}
      {pending?.state === "starting" && <p role="status">Получаем код устройства…</p>}
      {pending?.state === "waiting" && pending.url === signInUrl && pending.code && (
        <div className="stack cardDeviceLogin">
          <p>Откройте страницу OpenAI, войдите в нужный аккаунт и введите код устройства.</p>
          <div className="actions">
            <code aria-label="Код устройства">{pending.code}</code>
            <button type="button" onClick={async () => {
              try {
                await navigator.clipboard.writeText(pending.code);
                markCopied(true);
              } catch {
                fail("Выделите код и скопируйте его вручную.");
              }
            }}>{copied ? "Скопировано" : "Скопировать код"}</button>
            <a href={signInUrl} target="_blank" rel="noopener noreferrer">Открыть вход OpenAI ↗</a>
          </div>
          <small role="status">Ожидаем подтверждения входа.</small>
        </div>
      )}
      {pending?.state === "waiting" && !pending.code && <p role="status">Подключение начато в другой админской сессии.</p>}
      {pending?.state === "failed" && (
        <p role="alert">{pending.error === "login_expired" ? "Срок кода истёк. Запросите новый код."
          : "Подключить аккаунт не удалось. Проверьте, разрешён ли вход по коду устройства в настройках ChatGPT."}</p>
      )}
      <div className="actions">
        {!account ? <button type="button" onClick={() => load()}>Повторить проверку</button>
          : waiting ? <button type="button" disabled={busy} onClick={() => load("cancel")}>Отменить подключение</button>
            : <button type="button" className="primary" disabled={busy} onClick={() => load("connect")}>
              {busy ? "Подключаем…" : active ? "Сменить аккаунт" : "Подключить ChatGPT"}
            </button>}
      </div>
    </section>
  );
}
