// Render de un proyecto (MP4, fotograma, hoja de contacto o imagen de diapositiva). Lo comparten la app (Exportar),
// el conector (render/frame/sheet/carousel/package) y el paquete de publicación, para que todos salgan idénticos.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { buildExport } = require('./export');
const subtitles = require('./subtitles');
const ff = require('./ffmpeg');
const S = require('./shared');

const TMP = () => { const d = path.join(os.tmpdir(), 'caplis-render'); fs.mkdirSync(d, { recursive: true }); return d; };

// Proyecto tal y como lo guarda Noctcut (audioLanes) o ya aplanado por el editor (audio).
function flatten(project) {
  if (Array.isArray(project.audio)) return project;
  const audio = [];
  (project.audioLanes || []).forEach((lane) => lane.forEach((c) => {
    const m = (project.media || {})[c.mediaId] || {};
    audio.push({ ...c, role: c.role || (m.isVoice ? 'voice' : 'sfx') });
  }));
  return { ...project, audio };
}

async function renderProject(project, outPath, opts = {}, onProgress = () => {}, signal = null) {
  const flat = flatten(project);
  const all = S.effectiveTexts(project);
  // Textos con emoji: la app los manda ya dibujados (t.png, emojis en color); libass solo sabe pintarlos en blanco y negro.
  const pngs = [];
  const texts = all.filter((t) => !t.img && !t.hidden && !t.png);
  const images = all.filter((t) => t.img && !t.hidden).map((t) => { const m = (project.media || {})[t.img] || {}; return { ...t, path: m.path, video: m.kind === 'video' }; }).filter((t) => t.path);
  for (const t of all.filter((x) => x.png && !x.img && !x.hidden)) {
    const m = /^data:image\/png;base64,(.+)$/.exec(t.png); if (!m) continue;
    const f = path.join(TMP(), `txt-${process.pid}-${Date.now()}-${pngs.length}.png`);
    fs.mkdirSync(TMP(), { recursive: true }); fs.writeFileSync(f, Buffer.from(m[1], 'base64')); pngs.push(f);
    images.push({ path: f, start: t.start, end: t.end, x: t.pngX ?? t.x, y: t.y, w: t.pngW, opacity: 1, move: t.anim === 'slide' ? 0.04 : t.anim === 'drop' ? -0.12 : 0 });
  }
  let subsAss = null, textAss = null;
  if (project.captions && project.captions.burn && (project.captions.items || []).length) subsAss = subtitles.writeAssFile(project.captions.items, project.captions.style, project.settings, TMP());
  if (texts.length) textAss = subtitles.writeTextsAssFile(texts, project.settings, TMP());
  try {
    const { args, duration } = buildExport(flat, outPath, { ...opts, subsAss, textAss, images });
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    await ff.runWithProgress(args, duration, onProgress, signal ? { signal } : {});
    return { output: outPath, durationSec: duration };
  } finally {
    for (const f of [subsAss, textAss, ...pngs]) if (f) try { fs.unlinkSync(f); } catch {}
  }
}

// Sonido del montaje completo en un WAV (16 kHz mono): lo que se oye en el MP4, con los tiempos de la línea de tiempo.
async function renderAudioMix(project, outPath, onProgress = () => {}, signal = null) {
  const { args, duration } = buildExport(flatten(project), outPath, { audioOnly: true });
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  await ff.runWithProgress(args, duration, onProgress, signal ? { signal } : {});
  return outPath;
}

module.exports = { renderProject, renderAudioMix, flatten };
