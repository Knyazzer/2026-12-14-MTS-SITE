import { jingle } from "./content";

const rate = 44100;
export const source = (clip) => ART["snd/" + clip.file + ".mp3"];

// Only decode the three selected sources at export time. All previews use the original MP3s.
export async function mix(picks) {
  const clips = picks.map((index, i) => jingle[i][index]);
  const decoder = new OfflineAudioContext(2, 1, rate);
  const stereo = await Promise.all(
    clips.map(async (clip) => {
      const response = await fetch(source(clip));
      if (!response.ok) throw Error("Не удалось загрузить запись");
      const audio = await decoder.decodeAudioData(await response.arrayBuffer());
      return [audio.getChannelData(0), audio.getChannelData(audio.numberOfChannels - 1)];
    }),
  );
  const wav = renderJingle(stereo, clips[0].tail);
  return URL.createObjectURL(new Blob([wav], { type: "audio/wav" }));
}

// Interleave stereo frames, preserve the music ending and keep headroom in the summed audio.
export function renderJingle([music, effect, voice], tail) {
  const voiceStart = Math.max(0, music[0].length - voice[0].length - Math.round(tail * rate));
  const voiceEnd = voiceStart + voice[0].length;
  const length = Math.max(music[0].length, effect[0].length, voiceEnd);
  const frames = new Float32Array(length * 2);
  const attack = rate * 0.18,
    release = rate * 0.32;
  let peak = 0;
  for (let i = 0; i < length; i++) {
    const voiceBlend = Math.max(
      0,
      Math.min(1, 1 + (i - voiceStart) / attack, 1 + (voiceEnd - i) / release),
    );
    const bed = (1 - 0.65 * voiceBlend) * (i < effect[0].length ? 0.77 + (0.23 * i) / effect[0].length : 1);
    for (let c = 0; c < 2; c++) {
      const m = i < music[c].length ? music[c][i] * bed : 0;
      const fx = i < effect[c].length ? effect[c][i] * 0.89 : 0;
      const phrase = i >= voiceStart && i < voiceEnd ? voice[c][i - voiceStart] : 0;
      const value = m + fx + phrase;
      frames[2 * i + c] = value;
      peak = Math.max(peak, Math.abs(value));
    }
  }
  if (!(peak > 0)) throw Error("Empty audio");
  const gain = Math.min(1, 0.86 / peak);
  const buffer = new ArrayBuffer(44 + frames.length * 2),
    view = new DataView(buffer);
  for (const [offset, label] of [
    [0, "RIFF"],
    [8, "WAVEfmt "],
    [36, "data"],
  ]) {
    for (let i = 0; i < label.length; i++) view.setUint8(offset + i, label.charCodeAt(i));
  }
  for (const [offset, n] of [
    [4, buffer.byteLength - 8],
    [16, 16],
    [24, rate],
    [28, rate * 4],
    [40, buffer.byteLength - 44],
  ])
    view.setUint32(offset, n, true);
  for (const [offset, n] of [
    [20, 1],
    [22, 2],
    [32, 4],
    [34, 16],
  ])
    view.setUint16(offset, n, true);
  for (let i = 0; i < frames.length; i++)
    view.setInt16(44 + 2 * i, Math.round(frames[i] * gain * 32767), true);
  return buffer;
}
