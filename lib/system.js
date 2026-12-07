// Comprobación del equipo y componentes opcionales: qué hay instalado y cómo instalar lo que falta con un clic.
// Pensado para quien descarga Noctcut sin saber nada de ffmpeg ni de Python.
const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const run = (cmd, args, opts = {}) => {
  try { return spawnSync(cmd, args, { encoding: 'utf8', windowsHide: true, timeout: 15000, ...opts }); } catch { return { status: -1, stdout: '', stderr: '' }; }
};
const ok = (r) => r && r.status === 0;

// Python real (no el atajo de la Microsoft Store, que responde «Python was not found»).
function findPython() {
  if (process.env.CAPLIS_PYTHON) return process.env.CAPLIS_PYTHON;
  for (const c of ['python', 'py', 'python3']) {
    const r = run(c, ['--version']);
    if (/Python \d+\.\d+/.test((r.stdout || '') + (r.stderr || '')) && ok(r)) return c;
  }
  // Instalado con winget en esta sesión: aún no está en el PATH del proceso
  const base = process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs', 'Python');
  try {
    const dirs = fs.readdirSync(base).filter((d) => /^Python3\d+/.test(d)).sort().reverse();
    for (const d of dirs) { const exe = path.join(base, d, 'python.exe'); if (fs.existsSync(exe)) return exe; }
  } catch {}
  return null;
}

function hasModule(py, mod) {
  if (!py) return false;
  return ok(run(py, ['-c', `import importlib.util,sys; sys.exit(0 if importlib.util.find_spec("${mod}") else 1)`]));
}

function check() {
  const ff = require('./ffmpeg');
  const ffr = run(ff.FFMPEG, ['-version']);
  const py = findPython();
  const enh = (() => { try { return require('./enhance').available(); } catch { return {}; } })();
  const hasWinget = ok(run('winget', ['--version']));
  const r = {
    ffmpeg: ok(ffr), ffmpegVersion: ok(ffr) ? (String(ffr.stdout).match(/ffmpeg version (\S+)/) || [])[1] || '' : '',
    python: !!py, pythonCmd: py,
    whisper: hasModule(py, 'faster_whisper'),
    edgeTts: hasModule(py, 'edge_tts') || ok(run('edge-tts', ['--version'])),
    deepFilter: !!(enh && enh.iaLocal),
    winget: hasWinget,
  };
  // Para probar la experiencia de un PC sin componentes: NOCTCUT_FAKE_MISSING=whisper,edgeTts,python
  for (const k of String(process.env.NOCTCUT_FAKE_MISSING || '').split(',').filter(Boolean)) r[k] = false;
  return r;
}

// Qué ejecuta cada instalación (visible para el usuario antes de aceptar).
function plan(component) {
  const py = findPython() || 'python';
  switch (component) {
    case 'ffmpeg': return { cmd: 'winget', args: ['install', '-e', '--id', 'Gyan.FFmpeg', '--accept-source-agreements', '--accept-package-agreements'], label: 'Instalando ffmpeg (motor de vídeo)…', restart: true };
    case 'python': return { cmd: 'winget', args: ['install', '-e', '--id', 'Python.Python.3.12', '--scope', 'user', '--accept-source-agreements', '--accept-package-agreements'], label: 'Instalando Python…', restart: false };
    case 'whisper': return { cmd: py, args: ['-m', 'pip', 'install', '--upgrade', 'faster-whisper'], label: 'Instalando subtítulos automáticos (faster-whisper)…' };
    case 'edgeTts': return { cmd: py, args: ['-m', 'pip', 'install', '--upgrade', 'edge-tts'], label: 'Instalando voces neuronales (edge-tts)…' };
    default: return null;
  }
}

function install(component, onProgress = () => {}, signal) {
  const p = plan(component);
  if (!p) return Promise.reject(new Error('Componente desconocido: ' + component));
  return new Promise((resolve, reject) => {
    onProgress(0.05, p.label);
    let out = '', tick = 0.05;
    const child = spawn(p.cmd, p.args, { windowsHide: true });
    const timer = setInterval(() => { tick = Math.min(0.92, tick + (0.95 - tick) * 0.04); onProgress(tick, p.label); }, 700);
    const eat = (d) => { out += d; if (out.length > 20000) out = out.slice(-20000); };
    child.stdout.on('data', eat); child.stderr.on('data', eat);
    if (signal) signal.addEventListener('abort', () => { try { child.kill(); } catch {} });
    child.on('error', (e) => { clearInterval(timer); reject(new Error(e.code === 'ENOENT' ? `No se encontró «${p.cmd}».` : e.message)); });
    child.on('close', (code) => {
      clearInterval(timer);
      // winget devuelve != 0 si ya estaba instalado: lo damos por bueno
      if (code === 0 || /already installed|ya est[aá] instalad|No newer package|No se encontr[oó] ninguna actualizaci/i.test(out)) { onProgress(1, 'Listo'); resolve({ ok: true, restart: !!p.restart, log: out.slice(-1500) }); }
      else reject(new Error('La instalación no terminó bien (código ' + code + '). ' + out.trim().split(/\r?\n/).slice(-3).join(' ').slice(0, 300)));
    });
  });
}

module.exports = { check, install, plan, findPython };
