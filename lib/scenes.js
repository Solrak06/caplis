// Cambios de plano (escenas) de un vídeo, con el detector de escena de ffmpeg sobre una copia pequeña.
// Devuelve los segundos (relativos al archivo) donde empieza cada plano nuevo, separados al menos `minGap` s.
const { run, FFMPEG } = require('./ffmpeg');

async function scenes(file, from = 0, dur = 0, { threshold = 0.3, minGap = 1.0, onProgress } = {}) {
  const args = ['-hide_banner', '-threads', '0'];
  if (from > 0) args.push('-ss', String(from));
  if (dur > 0) args.push('-t', String(dur));
  // escalado rápido a 192 px: el detector solo necesita la imagen pequeña (≈20× más rápido que el tiempo real)
  args.push('-i', file, '-an', '-sn', '-vf', `scale=192:-2:flags=fast_bilinear,select='gt(scene\\,${threshold})',metadata=print:file=-`, '-f', 'null', '-');
  const onStderr = onProgress && dur > 0 ? (s) => { const m = /time=(\d+):(\d+):([\d.]+)/.exec(s); if (m) onProgress(Math.min(0.99, (+m[1] * 3600 + +m[2] * 60 + +m[3]) / dur)); } : undefined;
  const { out } = await run(FFMPEG, args, { onStderr });
  const times = [];
  for (const m of out.matchAll(/pts_time:([\d.]+)/g)) {
    const t = from + parseFloat(m[1]);
    if (t - from < minGap || (dur > 0 && from + dur - t < minGap)) continue; // ni pegado al principio ni al final
    if (times.length && t - times[times.length - 1] < minGap) continue;
    times.push(Math.round(t * 1000) / 1000);
  }
  return times;
}

module.exports = { scenes };
