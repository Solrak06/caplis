// Narracion automatica (texto -> voz). Motores, todos gratuitos:
//  - "edge":       voces neuronales de Microsoft via edge-tts (gratis; requiere `pip install edge-tts`).
//  - "windows":    voces instaladas en Windows (gratis, sin internet, calidad basica).
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn, spawnSync } = require('child_process');
const { run, hashName, FFMPEG } = require('./ffmpeg');
const vs = require('./voicestudio');

// edge-tts: la orden «edge-tts» si está en el PATH; si no, «python -m edge_tts» (pip suele dejar Scripts fuera del PATH).
let EDGE = null;
function edgeCmd() {
  if (EDGE) return EDGE;
  try { if (spawnSync('edge-tts', ['--version'], { windowsHide: true }).status === 0) return (EDGE = ['edge-tts', []]); } catch {}
  const py = require('./system').findPython();
  if (py) { try { if (spawnSync(py, ['-m', 'edge_tts', '--version'], { windowsHide: true }).status === 0) return (EDGE = [py, ['-m', 'edge_tts']]); } catch {} }
  return null;
}
const hasEdgeTts = () => !!edgeCmd();
const runEdge = (args) => { const [cmd, pre] = edgeCmd() || ['edge-tts', []]; return run(cmd, [...pre, ...args]); };

async function windowsVoices() {
  const ps = 'Add-Type -AssemblyName System.Speech; (New-Object System.Speech.Synthesis.SpeechSynthesizer).GetInstalledVoices() | ForEach-Object { $_.VoiceInfo.Name + "|" + $_.VoiceInfo.Culture.Name }';
  // PowerShell a veces se cierra de golpe al cargar System.Speech con el PC muy ocupado: un reintento basta
  let out; try { ({ out } = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps])); } catch { await new Promise((r) => setTimeout(r, 400)); ({ out } = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps])); }
  return out.split(/\r?\n/).filter(Boolean).map((l) => {
    const [name, lang] = l.split('|');
    return { id: name.trim(), name: name.replace(/^Microsoft /, '').replace(/ Desktop$/, '').trim(), lang: (lang || '').trim() };
  });
}

async function edgeVoices() {
  const { out } = await runEdge(['--list-voices']);
  // Formato tabla: Name  Gender  ContentCategories  VoicePersonalities
  return out.split(/\r?\n/).map((l) => l.trim().split(/\s+/)).filter((c) => /^[a-z]{2}-[A-Z]{2}-/.test(c[0] || ''))
    .map((c) => ({ id: c[0], name: c[0].split('-').slice(2).join('-').replace(/Neural$/, ''), lang: c[0].split('-').slice(0, 2).join('-'), desc: c[1] || '' }));
}

// ── VoiceStudio: tu voz clonada, local ────────────────────────────────────────────────────────
// Trocea el texto en frases, genera N tomas de cada una, se queda con la que Whisper entiende
// mejor (las voces IA a veces se comen o balbucean palabras al azar) y las une con pausas naturales.
const SCRIPTS = path.join(__dirname, '..', 'engines');

function splitSentences(text) {
  const parts = text.replace(/\s+/g, ' ').trim().match(/[^.!?¿¡…]*[¿¡]?[^.!?…]*[.!?…]+["»”)]*|[^.!?…]+$/g) || [text];
  const out = [];
  for (let p of parts.map((s) => s.trim()).filter(Boolean)) {
    // frases muy cortas se juntan con la anterior (una toma de 1-2 palabras suena cortada)
    if (out.length && p.split(' ').length < 4) out[out.length - 1] += ' ' + p;
    else out.push(p);
  }
  // frases muy largas: partir por comas para que el modelo no se pierda
  return out.flatMap((s) => {
    if (s.length <= 220) return [s];
    const chunks = []; let cur = '';
    for (const c of s.split(/(?<=[,;:])\s+/)) { if ((cur + ' ' + c).length > 200 && cur) { chunks.push(cur); cur = c; } else cur = cur ? cur + ' ' + c : c; }
    if (cur) chunks.push(cur);
    return chunks;
  });
}

function pickBest(text, files) {
  return new Promise((resolve) => {
    if (files.length < 2) return resolve({ best: files[0], scores: [] });
    const out = path.join(os.tmpdir(), `caplis-takes-${process.pid}-${Date.now()}.json`);
    const py = require('./subtitles').PYTHON || 'python';
    const p = spawn(py, ['-I', path.join(SCRIPTS, 'pick_take.py'), '--text', text, '--lang', 'es', '--model', 'small', '--output', out, ...files],
      { windowsHide: true, env: { ...process.env, CAPLIS_FFMPEG: FFMPEG } });
    p.on('error', () => resolve({ best: files[0], scores: [] }));
    p.on('close', () => {
      try {
        const scores = JSON.parse(fs.readFileSync(out, 'utf8'));
        fs.rmSync(out, { force: true });
        scores.sort((a, b) => b.score - a.score);
        resolve({ best: scores[0].file, scores });
      } catch { resolve({ best: files[0], scores: [] }); } // sin Whisper: primera toma
    });
  });
}

async function speakVoiceStudio({ voice, text, speed = 1, takes = 3, model = vs.DEFAULT_MODEL, quality = false }, outDir, onProgress, signal) {
  const stop = () => { if (signal && signal.aborted) throw new Error('Cancelado'); };
  await vs.ensureServer((p, l) => onProgress(p * 0.05, l)); stop();
  const sentences = splitSentences(text);
  const id = hashName(text, `vs-${voice}-${model}-${speed}-${takes}-${Date.now()}`);
  const tmp = path.join(outDir, `tmp-${id}`);
  fs.mkdirSync(tmp, { recursive: true });
  const report = [];
  try {
    const chosen = [];
    const total = sentences.length * takes;
    let done = 0;
    const GOOD = 0.85, EXTRA = 2; // si ninguna toma dice bien la frase, 2 tomas más (una sola vez)
    for (let i = 0; i < sentences.length; i++) {
      const files = [];
      const gen = async (t, label) => {
        stop();
        onProgress(0.05 + 0.85 * Math.min(1, done / total), `Frase ${i + 1}/${sentences.length} · ${label}`);
        const f = path.join(tmp, `s${String(i).padStart(3, '0')}-t${t}.wav`);
        await vs.synth({ text: sentences[i], voice, model, speed, quality, seed: 1000 + i * 37 + t * 7919 }, f);
        files.push(f); done++;
      };
      for (let t = 0; t < takes; t++) await gen(t, `toma ${t + 1}/${takes}`);
      if (takes > 1) onProgress(0.05 + 0.85 * Math.min(1, done / total), `Frase ${i + 1}/${sentences.length} · eligiendo la mejor toma`);
      let { best, scores } = await pickBest(sentences[i], files);
      if (takes > 1 && scores.length && scores[0].match < GOOD) {
        for (let t = takes; t < takes + EXTRA; t++) await gen(t, `reintento ${t - takes + 1}/${EXTRA} (la voz se trabó)`);
        ({ best, scores } = await pickBest(sentences[i], files));
      }
      stop(); chosen.push(best);
      report.push({ sentence: sentences[i], take: path.basename(best), scores: scores.map((s) => ({ take: path.basename(s.file), match: s.match, heard: s.heard })) });
    }
    // unir con 0,28 s de pausa entre frases (respiración natural); todo a 48 kHz mono
    stop(); onProgress(0.93, 'Uniendo frases');
    const slug = text.trim().slice(0, 28).replace(/[^\p{L}\p{N} ]/gu, '').trim() || 'narracion';
    const out = path.join(outDir, `Narracion - ${slug} - ${id}.wav`);
    const args = ['-y', '-v', 'error'];
    chosen.forEach((f) => args.push('-i', f));
    const pads = chosen.map((_, k) => `[${k}:a]aresample=48000,aformat=channel_layouts=mono,apad=pad_dur=${k < chosen.length - 1 ? 0.28 : 0}[a${k}]`);
    const filter = `${pads.join(';')};${chosen.map((_, k) => `[a${k}]`).join('')}concat=n=${chosen.length}:v=0:a=1[o]`;
    args.push('-filter_complex', filter, '-map', '[o]', '-c:a', 'pcm_s16le', out);
    await run(FFMPEG, args);
    fs.writeFileSync(out.replace(/\.wav$/, '.tomas.json'), JSON.stringify(report, null, 2), 'utf8');
    return out;
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

async function listEngines() {
  const engines = [];
  // primero lo rápido; la voz clonada (lenta: varias tomas por frase) se elige a propósito
  if (hasEdgeTts()) engines.push({ id: 'edge', name: 'Microsoft Neural (gratis)' });
  engines.push({ id: 'windows', name: 'Windows (sin internet)' });
  if (vs.installed()) engines.push({ id: 'voicestudio', name: 'Tu voz clonada · VoiceStudio (local, lenta)' });
  return engines;
}

async function listVoices(engine) {
  if (engine === 'voicestudio') return vs.voices();
  if (engine === 'edge') return edgeVoices();
  return windowsVoices();
}

/** Genera la narracion. Devuelve la ruta del archivo de audio. */
async function speak({ engine, voice, text, speed = 1, takes, model, quality }, outDir, onProgress = () => {}, signal = null) {
  if (!text || !text.trim()) throw new Error('Escribe el texto a narrar.');
  fs.mkdirSync(outDir, { recursive: true });
  if (engine === 'voicestudio') return speakVoiceStudio({ voice, text, speed, takes: Math.max(1, Math.min(4, +takes || 3)), model: model || vs.DEFAULT_MODEL, quality }, outDir, onProgress, signal);
  const id = hashName(text, `${engine}-${voice}-${speed}-${Date.now()}`);
  const slug = text.trim().slice(0, 28).replace(/[^\p{L}\p{N} ]/gu, '').trim() || 'narracion';

  const txt = path.join(outDir, `tts-${id}.txt`);
  fs.writeFileSync(txt, text, 'utf8');
  try {
    if (engine === 'edge') {
      const out = path.join(outDir, `Narracion - ${slug} - ${id}.mp3`);
      const pct = Math.round((speed - 1) * 100);
      await runEdge(['--voice', voice, `--rate=${pct >= 0 ? '+' : ''}${pct}%`, '--file', txt, '--write-media', out]);
      return out;
    }
    const out = path.join(outDir, `Narracion - ${slug} - ${id}.wav`);
    const rate = Math.max(-10, Math.min(10, Math.round((speed - 1) * 10)));
    const ps = [
      'Add-Type -AssemblyName System.Speech',
      '$s = New-Object System.Speech.Synthesis.SpeechSynthesizer',
      voice ? `$s.SelectVoice('${String(voice).replace(/'/g, "''")}')` : '',
      `$s.Rate = ${rate}`,
      `$s.SetOutputToWaveFile('${out.replace(/'/g, "''")}')`,
      `$s.Speak([IO.File]::ReadAllText('${txt.replace(/'/g, "''")}', [Text.Encoding]::UTF8))`,
      '$s.Dispose()',
    ].filter(Boolean).join('; ');
    await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps]);
    return out;
  } finally {
    fs.rmSync(txt, { force: true });
  }
}

module.exports = { listEngines, listVoices, speak, splitSentences, stopServers: vs.stop };
