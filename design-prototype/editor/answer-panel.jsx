import { useEffect, useRef, useState } from "react";
import { answerSnapshot, eligibleAnswers } from "./answer-draw.mjs";
import { startInteraction } from "../telemetry";

const supportedMP4 = () => ["video/mp4;codecs=avc1.42001f", "video/mp4"]
  .find((type) => globalThis.MediaRecorder?.isTypeSupported(type));

function paint(canvas, draw, elapsed) {
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#29215f";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "#ff0032";
  ctx.fillRect(42, 42, 54, 54);
  function text(value, x, y, size) {
    ctx.fillStyle = "#fff";
    ctx.font = size + "px Text, Arial, sans-serif";
    ctx.fillText(value, x, y, canvas.width - x - 42);
  }
  text("Новогодняя распаковка 2027", 114, 80, 30);
  text("Окошко №" + draw.round + " · участников: " + draw.count, 42, 157, 30);
  if (elapsed < 2200) {
    text("Выбираем участника №" + (Math.floor(elapsed / 90) % draw.count + 1), 42, 270, 40);
  } else {
    text("Победитель", 42, 242, 35);
    text(draw.winner.first + " " + draw.winner.last, 42, 320, 52);
    text("Номер участника в протоколе: " + (draw.winnerIndex + 1), 42, 426, 25);
  }
  text("SHA-256 " + draw.hash, 42, 497, 17);
}

function recordMP4(canvas, draw, type, signal) {
  paint(canvas, draw, 0);
  const stream = canvas.captureStream(30);
  return new Promise((resolve, reject) => {
    const chunks = [];
    let recorder, frames, deadline;
    function cleanup() {
      clearInterval(frames);
      clearTimeout(deadline);
      signal.removeEventListener("abort", cancel);
      for (const track of stream.getTracks()) track.stop();
    }
    function cancel() {
      reject(new DOMException("Запись остановлена", "AbortError"));
      if (recorder?.state === "recording") recorder.stop();
      cleanup();
    }
    try {
      recorder = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 1800000 });
      recorder.ondataavailable = ({ data }) => { if (data.size) chunks.push(data); };
      recorder.onerror = (event) => {
        cleanup();
        reject(event.error ?? new Error("Не удалось записать MP4"));
      };
      recorder.onstop = () => {
        cleanup();
        if (chunks.length) resolve(new Blob(chunks, { type: "video/mp4" }));
        else reject(new Error("Не удалось записать MP4"));
      };
      const start = performance.now();
      function animate() {
        paint(canvas, draw, performance.now() - start);
        stream.getVideoTracks()[0]?.requestFrame?.();
      }
      signal.addEventListener("abort", cancel, { once: true });
      recorder.start();
      animate();
      frames = setInterval(animate, 1000 / 30);
      deadline = setTimeout(() => {
        if (recorder.state === "recording") recorder.stop();
      }, 4500);
    } catch (error) {
      cleanup();
      reject(error);
    }
  });
}

export function AnswerPanel({ round, rows, data, mutate, busy, toast }) {
  const [draft, edit] = useState(null);
  const [recording, setRecording] = useState(false);
  const [video, setVideo] = useState("");
  const [reveal, setReveal] = useState(false);
  const canvas = useRef(null);
  const controller = useRef(null);
  const item = data.answerRounds?.find((row) => row.round === round);
  const correct = item?.correct ?? "";
  const draw = item?.draw;
  const candidates = eligibleAnswers(rows.filter((row) => !data.blocked.includes(row.author)), round, correct);
  const drawOpen = data.answerDrawOpen?.includes(round);
  const type = supportedMP4();
  const filename = "rozygrysh-okoshko-" + round + ".mp4";
  useEffect(() => () => controller.current?.abort(), []);
  useEffect(() => () => { if (video) URL.revokeObjectURL(video); }, [video]);

  async function saveVideo(finalDraw) {
    if (!type || controller.current || !canvas.current) return;
    const measurement = startInteraction("draw_video");
    const active = new AbortController();
    controller.current = active;
    setRecording(true);
    try {
      const file = await recordMP4(canvas.current, finalDraw, type, active.signal);
      const url = URL.createObjectURL(file);
      setVideo(url);
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      link.click();
      measurement.finish();
    } catch {
      measurement.finish(active.signal.aborted ? "cancelled" : "failed");
      if (!active.signal.aborted) toast("Результат сохранён. Запись MP4 можно повторить.");
    } finally {
      controller.current = null;
      if (!active.signal.aborted) setRecording(false);
    }
  }

  async function runDraw() {
    try {
      setReveal(true);
      const snapshot = new TextEncoder().encode(answerSnapshot(round, correct, candidates));
      const hash = [...new Uint8Array(await crypto.subtle.digest("SHA-256", snapshot))]
        .map((byte) => byte.toString(16).padStart(2, "0")).join("");
      if (!await mutate("answer-draw", { round, correct, hash }, "Результат розыгрыша сохранён")) setReveal(false);
    } catch {
      setReveal(false);
      toast("Не удалось запустить розыгрыш. Обновите кабинет.");
    }
  }

  return (
    <section className="paper stack answerPanel" aria-label="Розыгрыш">
      <h2>Окошко №{round} · правильный ответ и розыгрыш</h2>
      <form className="line" onSubmit={async (event) => {
        event.preventDefault();
        if (await mutate("answer-key", { round, correct: draft ?? correct }, "Правильный ответ сохранён")) edit(null);
      }}>
        <label>
          Правильный ответ
          <input value={draft ?? correct} onChange={(event) => edit(event.target.value)} maxLength={40} disabled={!!draw || busy} />
        </label>
        <button type="submit" disabled={!!draw || busy || !(draft ?? correct).trim() || (draft ?? correct) === correct}>Сохранить ответ</button>
      </form>
      {draw ? (
        <div className="stack">
          <div className={"drawWinner" + (reveal ? " drawReveal" : "")} role="status" aria-atomic="true">
            <strong>Победитель · {draw.winner.first} {draw.winner.last}</strong>
            <span>{draw.winner.email}</span>
            <small>№{draw.winnerIndex + 1} из {draw.count} · {new Date(draw.at).toLocaleString("ru-RU", { timeZone: "Europe/Moscow" })} МСК</small>
          </div>
          <small className="answerProof">SHA-256 {draw.hash}</small>
          <div className="line">
            <a href={"/admin/api/answer-draw/" + round} download={"protokol-okoshko-" + round + ".json"}>Скачать протокол</a>
            {video ? <a href={video} download={filename}>Скачать MP4</a> : type && (
              <button type="button" disabled={recording} onClick={() => saveVideo(draw)}>
                {recording ? "Записываем MP4…" : "Скачать запись MP4"}
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="stack">
          <span>Участников с верным ответом и подтверждённой почтой: {candidates.length}</span>
          {!drawOpen && <small>Розыгрыш откроется после завершения приёма ответов.</small>}
          <button type="button" className="primary" disabled={busy || !drawOpen || !candidates.length || (draft !== null && draft !== correct)} onClick={runDraw}>
            Провести розыгрыш
          </button>
        </div>
      )}
      {draw && !type && <small>Выгрузка MP4 доступна в браузере с поддержкой записи H.264.</small>}
      <canvas ref={canvas} width="960" height="540" hidden={!recording} aria-label="Запись розыгрыша" />
    </section>
  );
}
