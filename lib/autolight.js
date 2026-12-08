// «Arreglar luz y color»: mide el brillo, el contraste y la saturación reales de un clip (signalstats de ffmpeg sobre
// unas pocas imágenes pequeñas) y propone ajustes suaves de brillo/contraste/saturación para que no quede oscuro,
// quemado ni apagado. Devuelve valores en las mismas unidades que los deslizadores de Ajustes. Todo local.
const { run, FFMPEG } = require('./ffmpeg');

async function measure(file, from = 0, dur = 0, isImage = false) {
  const args = ['-hide_banner', '-nostats', '-threads', '0'];
  if (!isImage) {
    if (dur > 60) { from += (dur - 60) / 2; dur = 60; } // con 60 s del centro basta
    if (from > 0) args.push('-ss', String(from));
    if (dur > 0) args.push('-t', String(dur));
  }
  const rate = isImage ? '' : `fps=${dur > 0 ? Math.max(0.5, Math.min(4, 24 / dur)).toFixed(2) : 1},`;
  args.push('-i', file, '-an', '-sn', '-vf', `${rate}scale=160:-2,signalstats,metadata=print:file=-`, '-frames:v', isImage ? '1' : '200', '-f', 'null', '-');
  const { out } = await run(FFMPEG, args);
  const acc = { YAVG: [], YLOW: [], YHIGH: [], SATAVG: [] };
  for (const line of out.split(/\r?\n/)) {
    const m = /lavfi\.signalstats\.(YAVG|YLOW|YHIGH|SATAVG)=([\d.]+)/.exec(line);
    if (m) acc[m[1]].push(parseFloat(m[2]));
  }
  const med = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
  return { mean: med(acc.YAVG), low: med(acc.YLOW), high: med(acc.YHIGH), sat: med(acc.SATAVG), frames: acc.YAVG.length };
}

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const r2 = (v) => Math.round(v * 100) / 100;

// Del análisis a ajustes { brightness, contrast, saturation } (por defecto 0, 1, 1) y un resumen en palabras.
function suggest(st) {
  if (!st || st.mean == null) return null;
  const range = Math.max(20, st.high - st.low);
  // contraste: estirar si la imagen está «lavada» (rango corto); nunca aplastarla mucho
  const contrast = range < 150 && range > 25 ? clamp(165 / range, 1, 1.35) : 1; // ≤25: imagen plana (un fondo liso), no se estira
  const meanAfter = 128 + (st.mean - 128) * contrast;
  // brillo: solo si la media queda fuera de lo normal (95–160 de 255); se lleva al borde de esa franja, con prudencia
  const target = meanAfter < 95 ? 108 : meanAfter > 160 ? 150 : meanAfter;
  const brightness = clamp((target - meanAfter) / 255, -0.15, 0.2);
  // saturación: dar vida a lo apagado, no tocar lo que ya tiene color
  const saturation = st.sat < 18 ? 1.25 : st.sat < 28 ? 1.12 : 1;
  const res = { brightness: r2(brightness), contrast: r2(contrast), saturation: r2(saturation) };
  if (Math.abs(res.brightness) < 0.03) res.brightness = 0;
  if (Math.abs(res.contrast - 1) < 0.04) res.contrast = 1;
  const what = [];
  if (res.brightness > 0) what.push('más luz'); else if (res.brightness < 0) what.push('menos luz');
  if (res.contrast > 1) what.push('más contraste'); else if (res.contrast < 1) what.push('menos contraste');
  if (res.saturation > 1) what.push('más color');
  return { ...res, what, stats: st };
}

async function autolight(file, from, dur, isImage) {
  let st = await measure(file, from, dur, isImage);
  if (!st.frames && !isImage) st = await measure(file, 0, 0, true); // una imagen suelta
  return suggest(st);
}

module.exports = { autolight, measure, suggest };
