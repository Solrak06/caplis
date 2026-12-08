// Resumen automático: los momentos con más energía de sonido de un tramo (risas, gritos, acción, frases fuertes).
// Mide la sonoridad momentánea (EBU R128, cada 0,1 s) con ffmpeg y elige las mejores ventanas sin solaparse,
// en orden cronológico, hasta llenar `target` segundos. Todo local, sin modelos.
const { run, FFMPEG } = require('./ffmpeg');

// Sonoridad momentánea (LUFS) cada 0,1 s del tramo [from, from+dur) del archivo.
async function loudness(file, from = 0, dur = 0, onProgress) {
  const args = ['-hide_banner', '-nostats'];
  if (from > 0) args.push('-ss', String(from));
  if (dur > 0) args.push('-t', String(dur));
  args.push('-i', file, '-vn', '-sn', '-af', 'ebur128=metadata=1,ametadata=print:key=lavfi.r128.M:file=-', '-f', 'null', '-');
  const onStderr = onProgress && dur > 0 ? (s) => { const m = /time=(\d+):(\d+):([\d.]+)/.exec(s); if (m) onProgress(Math.min(0.99, (+m[1] * 3600 + +m[2] * 60 + +m[3]) / dur)); } : undefined;
  const { out } = await run(FFMPEG, args, { onStderr });
  const pts = []; let t = null;
  for (const line of out.split(/\r?\n/)) {
    const a = /pts_time:([\d.]+)/.exec(line); if (a) { t = parseFloat(a[1]); continue; }
    const b = /lavfi\.r128\.M=(-?[\d.]+|-inf)/.exec(line); if (b && t != null) { pts.push([t, b[1] === '-inf' ? -70 : Math.max(-70, parseFloat(b[1]))]); t = null; }
  }
  return pts;
}

// Elige ventanas de `seg` s (puede ampliarlas un poco para no cortar a mitad de un pico) que sumen ~target s.
function pickHighlights(pts, { target = 30, seg = 3, total = 0 } = {}) {
  if (!pts.length) return [];
  const end = total || pts[pts.length - 1][0];
  if (end <= target + 0.5) return [[0, end]];
  const step = 0.5, win = [];
  for (let a = 0; a + seg <= end + 1e-6; a += step) {
    const v = pts.filter(([t]) => t >= a && t < a + seg).map(([, l]) => l);
    if (!v.length) continue;
    // media en energía (no en dB), para que manden los picos de verdad
    const e = v.reduce((s, l) => s + Math.pow(10, l / 10), 0) / v.length;
    win.push({ a, b: a + seg, e });
  }
  win.sort((x, y) => y.e - x.e);
  const chosen = [];
  for (const w of win) {
    if (chosen.length * (seg + 0.8) >= target) break; // cada momento crece ~0,8 s al ajustar sus bordes al silencio
    if (chosen.some((c) => w.a < c.b + 0.5 && w.b > c.a - 0.5)) continue; // ni solapadas ni pegadas
    chosen.push(w);
  }
  chosen.sort((x, y) => x.a - y.a);
  // cada momento se alarga hasta el punto más silencioso cercano (≤0,6 s) para no cortar a mitad de una palabra
  const quiet = (lo, hi) => { let best = null; for (const [t, l] of pts) if (t >= lo && t <= hi && (!best || l < best[1])) best = [t, l]; return best ? best[0] : null; };
  chosen.forEach((w, i) => {
    const prevB = i ? chosen[i - 1].b : 0, qa = quiet(Math.max(prevB + 0.1, w.a - 0.6), w.a), qb = quiet(w.b, Math.min(end, w.b + 0.6));
    if (qa != null) w.a = qa; if (qb != null) w.b = qb + 0.1;
    w.a = Math.max(w.a, prevB); // nunca se pisa con el momento anterior
  });
  return chosen.map((w) => [Math.round(w.a * 100) / 100, Math.round(Math.min(end, w.b) * 100) / 100]);
}

async function highlights(file, from = 0, dur = 0, opts = {}) {
  // sin sonido (o si se pide): se guía por el movimiento de la imagen
  const pts = opts.motion ? await require('./autocrop').motionPts(file, from, dur, opts.onProgress) : await loudness(file, from, dur, opts.onProgress);
  return pickHighlights(pts, { ...opts, total: dur || 0 }).map(([a, b]) => [from + a, from + b]);
}

// ¿Voz o música? La voz hace pausas (muchos momentos 10 dB por debajo de su nivel normal); la música suena seguida.
// Mira como mucho 60 s del principio. Devuelve 'voice', 'music' o null si no está claro.
async function audioKind(file, dur = 0) {
  const pts = await loudness(file, 0, Math.min(dur || 60, 60));
  const v = pts.map(([, l]) => l).filter((l) => l > -69);
  if (v.length < 30) return null;
  const s = [...v].sort((a, b) => a - b), ref = s[Math.floor(s.length * 0.8)];
  // las pausas cuentan aunque sean silencio digital (puerta de ruido): se mide entre el primer y el último sonido
  const all = pts.map(([, l]) => l), a = all.findIndex((l) => l > -69), b = all.length - [...all].reverse().findIndex((l) => l > -69);
  const span = all.slice(a, b);
  const quiet = span.filter((l) => l < ref - 10).length / span.length; // la sonoridad «momentánea» (400 ms) suaviza las pausas
  return quiet > 0.08 ? 'voice' : quiet < 0.03 ? 'music' : null;
}

module.exports = { highlights, pickHighlights, loudness, audioKind };
