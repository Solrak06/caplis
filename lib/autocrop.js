// Encuadre automático («centrar en la acción»): al recortar un vídeo horizontal para vertical (o al revés), dónde
// conviene mirar. Mide el movimiento por columnas (o filas) en una copia diminuta del tramo y devuelve la posición
// del recorte (0 = izquierda/arriba, 1 = derecha/abajo) que deja dentro la mayor parte de la acción. Todo local.
const fs = require('fs');
const path = require('path');
const os = require('os');
const { run, FFMPEG } = require('./ffmpeg');

const GW = 64, GH = 36;

// Energía de movimiento por columna y por fila del tramo [from, from+dur) del archivo.
async function motionProfile(file, from = 0, dur = 0) {
  const out = path.join(os.tmpdir(), `noct-crop-${process.pid}-${Date.now()}.gray`);
  const args = ['-hide_banner', '-nostats', '-v', 'error', '-threads', '0'];
  // en clips largos basta con 90 s del centro (decodificar todo un vídeo largo tardaría minutos)
  if (dur > 90) { from += (dur - 90) / 2; dur = 90; }
  if (from > 0) args.push('-ss', String(from));
  if (dur > 0) args.push('-t', String(dur));
  // 4 imágenes por segundo, 64×36 en gris; tblend=difference deja solo lo que cambia entre una y la siguiente
  args.push('-i', file, '-an', '-sn', '-vf', `fps=4,scale=${GW}:${GH}:flags=area,format=gray,tblend=all_mode=difference`, '-f', 'rawvideo', '-y', out);
  try {
    await run(FFMPEG, args);
    const buf = fs.readFileSync(out), n = Math.floor(buf.length / (GW * GH));
    const cols = new Array(GW).fill(0), rows = new Array(GH).fill(0);
    for (let f = 0; f < n; f++) {
      const o = f * GW * GH;
      for (let y = 0; y < GH; y++) for (let x = 0; x < GW; x++) { const v = buf[o + y * GW + x]; if (v > 6) { cols[x] += v; rows[y] += v; } } // >6: ignora el ruido del sensor
    }
    return { cols, rows, frames: n };
  } finally { try { fs.unlinkSync(out); } catch {} }
}

// Mejor posición de una ventana que ocupa `frac` (0–1) del perfil: la que más energía deja dentro.
// Devuelve el valor de recorte 0–1 (0,5 = centro). Sin movimiento claro, el centro.
function bestWindow(profile, frac) {
  const N = profile.length, w = Math.max(1, Math.round(N * Math.min(1, frac)));
  if (w >= N) return 0.5;
  const total = profile.reduce((s, v) => s + v, 0); if (!(total > 0)) return 0.5;
  let sum = 0; for (let i = 0; i < w; i++) sum += profile[i];
  let best = sum, bi = 0;
  for (let i = 1; i + w <= N; i++) { sum += profile[i + w - 1] - profile[i - 1]; if (sum > best + 1e-9) { best = sum; bi = i; } }
  // si la acción está repartida (la mejor ventana apenas gana al centro), mejor centrado
  const ci = Math.round((N - w) / 2); let cs = 0; for (let i = ci; i < ci + w; i++) cs += profile[i];
  if (best < cs * 1.08) return 0.5;
  return Math.round((bi / (N - w)) * 100) / 100;
}

// srcW/srcH: tamaño del vídeo; outW/outH: tamaño del proyecto. Devuelve { cropX, cropY }.
async function autocrop(file, from, dur, srcW, srcH, outW, outH) {
  const { cols, rows } = await motionProfile(file, from, dur);
  const sa = srcW / srcH, oa = outW / outH;
  return sa > oa ? { cropX: bestWindow(cols, oa / sa), cropY: 0.5 } : { cropX: 0.5, cropY: bestWindow(rows, sa / oa) };
}

// Movimiento a lo largo del tiempo (para el resumen de vídeos sin sonido): [t, nivel] cada 0,5 s, con el nivel en
// una escala logarítmica como los dB, para que pickHighlights lo trate igual que la sonoridad.
async function motionPts(file, from = 0, dur = 0, onProgress) {
  const out = path.join(os.tmpdir(), `noct-mot-${process.pid}-${Date.now()}.gray`);
  const args = ['-hide_banner', '-nostats', '-threads', '0'];
  if (from > 0) args.push('-ss', String(from));
  if (dur > 0) args.push('-t', String(dur));
  args.push('-i', file, '-an', '-sn', '-vf', `fps=2,scale=${GW}:${GH}:flags=area,format=gray,tblend=all_mode=difference`, '-f', 'rawvideo', '-y', out);
  const onStderr = onProgress && dur > 0 ? (s) => { const m = /time=(\d+):(\d+):([\d.]+)/.exec(s); if (m) onProgress(Math.min(0.99, (+m[1] * 3600 + +m[2] * 60 + +m[3]) / dur)); } : undefined;
  try {
    await run(FFMPEG, args, { onStderr });
    const buf = fs.readFileSync(out), px = GW * GH, n = Math.floor(buf.length / px), pts = [];
    for (let f = 0; f < n; f++) {
      let s = 0; for (let i = f * px; i < (f + 1) * px; i++) if (buf[i] > 6) s += buf[i];
      const mean = s / px;
      // un cambio de plano cambia toda la imagen de golpe: no es «acción», se limita
      pts.push([(f + 1) * 0.5, 10 * Math.log10(Math.min(mean, 25) + 0.05)]);
    }
    return pts;
  } finally { try { fs.unlinkSync(out); } catch {} }
}

module.exports = { autocrop, motionProfile, bestWindow, motionPts };
