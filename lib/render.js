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
  const texts = all.filter((t) => !t.img && !t.hidden);
  const images = all.filter((t) => t.img && !t.hidden).map((t) => { const m = (project.media || {})[t.img] || {}; return { ...t, path: m.path, video: m.kind === 'video' }; }).filter((t) => t.path);
  let subsAss = null, textAss = null;
  if (project.captions && project.captions.burn && (project.captions.items || []).length) subsAss = subtitles.writeAssFile(project.captions.items, project.captions.style, project.settings, TMP());
  if (texts.length) textAss = subtitles.writeTextsAssFile(texts, project.settings, TMP());
  try {
    const { args, duration } = buildExport(flat, outPath, { ...opts, subsAss, textAss, images });
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    await ff.runWithProgress(args, duration, onProgress, signal ? { signal } : {});
    return { output: outPath, durationSec: duration };
  } finally {
    for (const f of [subsAss, textAss]) if (f) try { fs.unlinkSync(f); } catch {}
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
