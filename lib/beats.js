// Detección de ritmo (BPM y golpes) sin dependencias: ffmpeg decodifica a PCM mono y aquí se calcula la envolvente
// de ataques, el tempo por autocorrelación y la fase que mejor cae en los golpes.
const { spawn } = require('child_process');
const ff = require('./ffmpeg');

const SR = 11025, HOP = 128, WIN = 512; // ~11,6 ms por cuadro

function decode(file, from = 0, dur = 0) {
  return new Promise((resolve, reject) => {
    const args = ['-v', 'error', ...(from > 0 ? ['-ss', String(from)] : []), '-i', file, ...(dur > 0 ? ['-t', String(dur)] : []),
      '-vn', '-ac', '1', '-ar', String(SR), '-f', 's16le', 'pipe:1'];
    const p = spawn(ff.FFMPEG, args, { windowsHide: true });
    const chunks = []; let err = '';
    p.stdout.on('data', (d) => chunks.push(d));
    p.stderr.on('data', (d) => { err += d; });
    p.on('error', reject);
    p.on('close', (code) => {
      if (code !== 0) return reject(new Error(err.trim() || 'ffmpeg ' + code));
      const b = Buffer.concat(chunks); const n = b.length >> 1; const out = new Float32Array(n);
      for (let i = 0; i < n; i++) out[i] = b.readInt16LE(i * 2) / 32768;
      resolve(out);
    });
  });
}

// Envolvente de ataques: subida de energía (en log) por cuadro, sin la media local
function onsetEnvelope(x) {
  const n = Math.max(0, Math.floor((x.length - WIN) / HOP));
  const e = new Float32Array(n);
  for (let i = 0; i < n; i++) { let s = 0; const o = i * HOP; for (let k = 0; k < WIN; k++) s += x[o + k] * x[o + k]; e[i] = Math.log(1e-6 + s / WIN); }
  const on = new Float32Array(n);
  for (let i = 1; i < n; i++) on[i] = Math.max(0, e[i] - e[i - 1]);
  const W = Math.round(0.4 / (HOP / SR)); const out = new Float32Array(n); let acc = 0;
  for (let i = 0; i < n; i++) { acc += on[i]; if (i >= W) acc -= on[i - W]; const mean = acc / Math.min(i + 1, W); out[i] = Math.max(0, on[i] - mean); }
  return out;
}

function analyse(on) {
  const hopS = HOP / SR, n = on.length;
  if (n < 50) return null;
  // tempo: autocorrelación entre 70 y 180 BPM, con preferencia suave por ~110 BPM (evita doblar o partir el tempo)
  let best = null;
  for (let bpm = 70; bpm <= 180; bpm += 0.5) {
    const lag = 60 / bpm / hopS; const l0 = Math.floor(lag), fr = lag - l0;
    let s = 0;
    for (let i = 0; i + l0 + 1 < n; i++) s += on[i] * (on[i + l0] * (1 - fr) + on[i + l0 + 1] * fr);
    s /= (n - l0);
    const w = Math.exp(-0.5 * Math.pow(Math.log2(bpm / 110) / 0.9, 2));
    if (!best || s * w > best.score) best = { bpm, score: s * w, raw: s };
  }
  const period = 60 / best.bpm, lag = period / hopS;
  // fase: el desplazamiento cuyos golpes acumulan más ataque (con ±1 cuadro de margen)
  let ph = 0, phs = -1;
  for (let off = 0; off < lag; off++) {
    let s = 0;
    for (let t = off; t < n; t += lag) { const i = Math.round(t); s += Math.max(on[i] || 0, on[i - 1] || 0, on[i + 1] || 0); }
    if (s > phs) { phs = s; ph = off; }
  }
  const beats = []; for (let t = ph; t < n; t += lag) beats.push(+(t * hopS).toFixed(3));
  // confianza: cuánto destacan los golpes frente a la media de la envolvente
  let mean = 0; for (let i = 0; i < n; i++) mean += on[i]; mean /= n;
  const conf = mean > 0 ? (phs / beats.length) / mean : 0;
  return { bpm: Math.round(best.bpm * 10) / 10, period, beats, confidence: +conf.toFixed(2) };
}

// beats(file, from, dur) → { bpm, period, beats: [segundos desde «from»], confidence }
async function beats(file, from = 0, dur = 0) {
  const x = await decode(file, from, dur);
  return analyse(onsetEnvelope(x));
}

module.exports = { beats, analyse, onsetEnvelope };
