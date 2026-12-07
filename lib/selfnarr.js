// "Narrar yo": el usuario lee el guion tramo a tramo (como su programa GrabarMiVoz) y Noctcut
// procesa las tomas: recorta silencios, quita ruido (mejora "local" medida para voz real),
// ajusta la duración si no cabe en su hueco, revisa con Whisper que se dijo el texto
// y, si un tramo sale mal, permite rehacerlo con la voz clonada (VoiceStudio, local).
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { run, probe, FFMPEG } = require('./ffmpeg');
const enhance = require('./enhance');

const SCRIPTS = path.join(__dirname, '..', 'engines');
const safe = (s) => String(s || 'proyecto').replace(/[<>:"/\\|?*]+/g, '').trim() || 'proyecto';

// Emoción del guion -> perfil de VoiceStudio con su voz clonada (para rehacer tramos feos).
const PROFILE_BY_EMO = [
  [/entusias|épic|epic|energ|celebr|clímax|climax/i, '98fc60b3'],
  [/orgull|victoria|logro/i, '423e359e'],
  [/neutr|serio|analít|analit|laborator/i, 'c498f320'],
  [/divulg|didáct|didact|explica|regla/i, '7030ec4e'],
  [/narra|historia|misterio|suspense|tensi/i, '49e9a3aa'],
];
const profileFor = (emo) => (PROFILE_BY_EMO.find(([re]) => re.test(emo || '')) || [null, '14502fad'])[1];

function dirs(GENERATED, projectName) {
  const base = path.join(GENERATED, 'narrar yo', safe(projectName));
  const d = { base, takes: path.join(base, 'tomas'), done: path.join(base, 'procesadas') };
  Object.values(d).forEach((p) => fs.mkdirSync(p, { recursive: true }));
  return d;
}

/** Guarda la toma cruda (WAV que manda el renderer). */
function saveTake(GENERATED, projectName, index, buffer) {
  const d = dirs(GENERATED, projectName);
  const f = path.join(d.takes, `${String(index + 1).padStart(2, '0')}.wav`);
  fs.writeFileSync(f, Buffer.from(buffer));
  return f;
}

async function peakDb(file) {
  const { err } = await run(FFMPEG, ['-hide_banner', '-nostats', '-i', file, '-af', 'astats=metadata=0:reset=0', '-f', 'null', '-']);
  const m = [...err.matchAll(/Peak level dB:\s*(-?[\d.]+|-inf)/g)].pop();
  return m ? (m[1] === '-inf' ? -120 : +m[1]) : -120;
}

function whisperCheck(jobs) {
  return new Promise((resolve) => {
    if (!jobs.length) return resolve([]);
    const tmp = path.join(os.tmpdir(), `caplis-narrar-${process.pid}-${Date.now()}`);
    fs.writeFileSync(tmp + '.in.json', JSON.stringify(jobs), 'utf8');
    const py = require('./subtitles').PYTHON || 'python';
    const p = spawn(py, ['-I', path.join(SCRIPTS, 'pick_take.py'), '--batch', tmp + '.in.json', '--lang', 'es', '--model', 'small', '--output', tmp + '.out.json'],
      { windowsHide: true, env: { ...process.env, CAPLIS_FFMPEG: FFMPEG } });
    p.on('error', () => resolve([]));
    p.on('close', () => {
      try { resolve(JSON.parse(fs.readFileSync(tmp + '.out.json', 'utf8'))); } catch { resolve([]); }
      fs.rmSync(tmp + '.in.json', { force: true }); fs.rmSync(tmp + '.out.json', { force: true });
    });
  });
}

/**
 * Procesa todos los tramos grabados. plan: [{start,end,text,emo,take}]
 * Devuelve [{index, file, start, dur, match, heard, peak, tempo, issues:[...]}]
 */
async function processTakes(GENERATED, projectName, plan, onProgress = () => {}) {
  const d = dirs(GENERATED, projectName);
  const todo = plan.map((p, i) => ({ ...p, i })).filter((p) => p.take && fs.existsSync(p.take));
  const out = [];
  for (let k = 0; k < todo.length; k++) {
    const p = todo[k];
    onProgress(0.02 + 0.68 * (k / todo.length), `Limpiando tramo ${p.i + 1} (${k + 1}/${todo.length})`);
    const peak = await peakDb(p.take);
    // 1) recortar silencio al principio y al final (deja 80 ms de aire)
    const trimmed = path.join(d.done, `${String(p.i + 1).padStart(2, '0')}-recortada.wav`);
    await run(FFMPEG, ['-y', '-v', 'error', '-i', p.take, '-af',
      'silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.08:detection=rms,areverse,silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.12:detection=rms,areverse',
      '-ar', '48000', '-ac', '1', trimmed]);
    // 2) limpieza de voz real: cadena "local" nivel medio (medida en Noctcut contra voz+ruido)
    const enh = await enhance.enhance(trimmed, d.done, { mode: 'local', level: 'medio', loudness: -16 });
    let file = enh.path;
    // 3) si no cabe en su hueco, acelerar un poco (máx. 12 %, no se nota); si aún no cabe, se avisa
    const slot = (p.end ?? 0) - (p.start ?? 0);
    let dur = (await probe(file)).duration || 0, tempo = 1;
    const issues = [];
    if (slot > 0.3 && dur > slot + 0.25) {
      tempo = Math.min(1.12, dur / slot);
      const fitted = file.replace(/\.wav$/, ' (ajustada).wav');
      await run(FFMPEG, ['-y', '-v', 'error', '-i', file, '-af', `atempo=${tempo.toFixed(3)}`, fitted]);
      file = fitted; dur = (await probe(file)).duration || dur;
      if (dur > slot + 0.4) issues.push(`Dura ${dur.toFixed(1)} s y el hueco es de ${slot.toFixed(1)} s: lee un poco más rápido`);
    }
    if (peak > -0.3) issues.push('Satura (el micro recortó la voz): aléjate un poco o baja el volumen de entrada');
    out.push({ index: p.i, file, start: p.start ?? 0, dur, peak, tempo, issues, text: p.text, emo: p.emo });
  }
  // 4) Whisper: ¿se entendió el texto?
  onProgress(0.72, 'Comprobando que se entiende cada frase (Whisper)');
  const checks = await whisperCheck(out.map((o) => ({ file: o.file, text: o.text })));
  out.forEach((o, k) => {
    const c = checks[k];
    if (!c) return;
    o.match = c.match; o.heard = c.heard;
    if (c.match < 0.8) o.issues.push(`Se entiende mal: Whisper oyó «${c.heard}»`);
  });
  onProgress(1, 'Listo');
  return out;
}

/** Rehace UN tramo con la voz clonada (perfil según la emoción), pulido "Voz IA". */
async function cloneFragment(GENERATED, projectName, frag, onProgress = () => {}) {
  const tts = require('./tts');
  const d = dirs(GENERATED, projectName);
  const raw = await tts.speak({ engine: 'voicestudio', voice: profileFor(frag.emo), text: frag.text, takes: 3 }, path.join(d.done, 'clonadas'), onProgress);
  const r = await enhance.enhance(raw, path.join(d.done, 'clonadas'), { mode: 'voz-ia', level: 'suave', loudness: -16 });
  return { file: r.path, dur: (await probe(r.path)).duration || 0, profile: profileFor(frag.emo) };
}

module.exports = { saveTake, processTakes, cloneFragment, profileFor };
