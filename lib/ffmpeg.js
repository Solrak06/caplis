// Wrappers de ffmpeg / ffprobe: probe, miniaturas, forma de onda y ejecucion con progreso.
const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// Resuelve el binario a ruta absoluta (evita fallos ENOENT con los stubs de WinGet).
function resolveBin(name, envVar) {
  if (process.env[envVar]) return process.env[envVar];
  const exe = process.platform === 'win32' ? name + '.exe' : name;
  const finder = process.platform === 'win32' ? 'where' : 'which';
  const real = (p) => { try { return fs.realpathSync(p); } catch { return p; } };
  try {
    const r = spawnSync(finder, [exe], { encoding: 'utf8' });
    const hit = (r.stdout || '').split(/\r?\n/).map((s) => s.trim()).find((s) => s && fs.existsSync(s));
    if (hit) return real(hit); // sigue el symlink (los stubs de WinGet no son ejecutables por spawn)
  } catch {}
  for (const d of [
    'C:/ffmpeg/bin', process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Microsoft/WinGet/Links'),
    'C:/Program Files/ffmpeg/bin',
  ].filter(Boolean)) { const p = path.join(d, exe); if (fs.existsSync(p)) return p; }
  return name;
}

const FFMPEG = resolveBin('ffmpeg', 'CAPLIS_FFMPEG');
const FFPROBE = resolveBin('ffprobe', 'CAPLIS_FFPROBE');

const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp', '.bmp', '.gif']);

function run(bin, args, { cwd, onStderr, onStdout, signal } = {}) {
  if (cwd && !fs.existsSync(cwd)) cwd = undefined; // evita ENOENT por cwd inexistente
  // Windows limita la línea de órdenes a ~32 k caracteres (spawn ENAMETOOLONG en montajes con muchos planos y
  // sonidos): si se pasa, el grafo de filtros va en un archivo temporal (-/filter_complex <archivo>).
  let graphFile = null;
  const fi = args.indexOf('-filter_complex');
  if (fi >= 0 && args.reduce((n, a) => n + String(a).length + 3, 0) > 28000) {
    graphFile = path.join(require('os').tmpdir(), `caplis-grafo-${process.pid}-${Date.now()}.txt`);
    fs.writeFileSync(graphFile, String(args[fi + 1]), 'utf8');
    args = [...args.slice(0, fi), '-/filter_complex', graphFile, ...args.slice(fi + 2)];
  }
  const cleanup = () => { if (graphFile) { try { fs.unlinkSync(graphFile); } catch {} graphFile = null; } };
  return new Promise((resolve, reject) => {
    const p = spawn(bin, args, { cwd, windowsHide: true });
    p.on('error', cleanup); p.on('close', cleanup);
    let out = '';
    let err = '';
    p.stdout.on('data', (d) => { const s = d.toString(); out += s; onStdout && onStdout(s); });
    p.stderr.on('data', (d) => { const s = d.toString(); err += s; if (err.length > 200000) err = err.slice(-100000); onStderr && onStderr(s); });
    if (signal) signal.addEventListener('abort', () => p.kill('SIGKILL'), { once: true });
    p.on('error', reject);
    p.on('close', (code) => {
      if (code === 0) resolve({ out, err });
      else reject(new Error(`${path.basename(bin)} salio con codigo ${code}\n${err.split('\n').slice(-12).join('\n')}`));
    });
  });
}

async function probe(file) {
  const { out } = await run(FFPROBE, ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file]);
  const j = JSON.parse(out);
  const v = (j.streams || []).find((s) => s.codec_type === 'video' && !(s.disposition && s.disposition.attached_pic));
  const a = (j.streams || []).find((s) => s.codec_type === 'audio');
  const ext = path.extname(file).toLowerCase();
  const isImage = IMAGE_EXT.has(ext);
  let duration = parseFloat((j.format && j.format.duration) || (v && v.duration) || (a && a.duration) || '0') || 0;
  if (isImage) duration = 5;
  let fps = 30;
  if (v && v.avg_frame_rate && v.avg_frame_rate.includes('/')) {
    const [n, d] = v.avg_frame_rate.split('/').map(Number);
    if (d) fps = n / d;
  }
  // Vídeos del móvil: se guardan apaisados con una marca de giro; ffmpeg y el visor los enderezan, así que
  // las medidas que cuentan son las ya giradas (si no, un vertical se monta como 16:9).
  let rot = 0;
  if (v) {
    const sd = (v.side_data_list || []).find((d) => d.rotation != null);
    rot = Math.abs(Math.round(Number(sd ? sd.rotation : (v.tags && v.tags.rotate) || 0))) % 180;
  }
  const turned = rot === 90;
  return {
    path: file,
    name: path.basename(file),
    kind: isImage ? 'image' : v ? 'video' : a ? 'audio' : 'unknown',
    duration,
    hasVideo: !!v,
    hasAudio: !!a && !isImage,
    width: v ? (turned ? v.height : v.width) : 0,
    height: v ? (turned ? v.width : v.height) : 0,
    fps,
  };
}

function hashName(file, extra = '') {
  let st = '';
  try { const s = fs.statSync(file); st = `${s.size}-${s.mtimeMs}`; } catch {}
  return crypto.createHash('sha1').update(file + '|' + st + '|' + extra).digest('hex').slice(0, 16);
}

async function thumbnail(file, t, cacheDir) {
  const out = path.join(cacheDir, `thumb-${hashName(file, String(t))}.jpg`);
  if (fs.existsSync(out)) return out;
  // sin -ss en el instante 0: con fotos, ffmpeg 9 no saca ningún fotograma si se le pide buscar
  await run(FFMPEG, ['-y', '-v', 'error', ...(t > 0 ? ['-ss', String(t)] : []), '-i', file, '-frames:v', '1', '-vf', 'scale=240:-2', '-q:v', '4', out]);
  return out;
}

// Forma de onda como PNG transparente (se estira en la pista de la linea de tiempo).
async function waveform(file, cacheDir) {
  const out = path.join(cacheDir, `wave-${hashName(file)}.png`);
  if (fs.existsSync(out)) return out;
  await run(FFMPEG, ['-y', '-v', 'error', '-i', file, '-filter_complex',
    'aformat=channel_layouts=mono,compand=gain=4,showwavespic=s=1600x120:colors=#ffffff', '-frames:v', '1', out]);
  return out;
}

// Ejecuta ffmpeg informando del progreso (0..1) usando -progress.
function runWithProgress(args, totalSeconds, onProgress, opts = {}) {
  const full = ['-hide_banner', '-nostats', '-progress', 'pipe:1', ...args];
  let buf = '';
  return run(FFMPEG, full, {
    ...opts,
    onStdout: (s) => {
      buf += s;
      const lines = buf.split('\n');
      buf = lines.pop();
      for (const line of lines) {
        const m = line.match(/^out_time_(?:ms|us)=(\d+)/);
        if (m && totalSeconds > 0) onProgress && onProgress(Math.min(1, Number(m[1]) / 1e6 / totalSeconds));
      }
    },
  });
}

module.exports = { FFMPEG, FFPROBE, run, probe, thumbnail, waveform, runWithProgress, hashName };
