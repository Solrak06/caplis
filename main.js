// Noctcut - proceso principal de Electron.
const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');
const ff = require('./lib/ffmpeg');
const enhance = require('./lib/enhance');
const tts = require('./lib/tts');
const subtitles = require('./lib/subtitles');
const audiolib = require('./lib/audiolib');
const { buildExport } = require('./lib/export');
const versions = require('./lib/versions');
const catalogLib = require('./lib/catalog');
const renderLib = require('./lib/render');
const carouselLib = require('./lib/carousel');
const publishLib = require('./lib/publish');
const channelsLib = require('./lib/channels');
const { applyOps } = require('./lib/ops');
// Modo independiente («solo»): Noctcut sin la suite (Noctguion/Noctplan), sin canales ni Claude. Es lo normal para
// cualquiera que lo descargue de GitHub; se activa solo si falta la suite o con NOCTCUT_SOLO=1 (para probarlo aquí).
const SOLO = (() => {
  if (process.env.NOCTCUT_SOLO === '1') return true;
  if (process.env.NOCTCUT_SOLO === '0') return false;
  try {
    const d = JSON.parse(fs.readFileSync(path.join(__dirname, 'suite-datos.json'), 'utf8'));
    return !(d.apps || []).some((a) => a.id !== 'caplis' && a.exe && fs.existsSync(a.exe));
  } catch { return true; }
})();
ipcMain.on('app:mode', (e) => { e.returnValue = { solo: SOLO, version: app.getVersion() }; });
// Suite: una sola ventana y saltar a Noctguion/Noctplan con el mismo canal (Desktop\Iconos\Suite)
if (!SOLO) require('./suite-main').instalar({ app: 'caplis', electron: require('electron'), ventana: () => win, unico: process.env.CAPLIS_OFFSCREEN !== '1' });
else {
  app.setAppUserModelId('Noctcut');
  if (process.env.CAPLIS_OFFSCREEN !== '1' && !app.requestSingleInstanceLock()) app.quit();
  app.on('second-instance', () => { if (win && !win.isDestroyed()) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); } });
  ipcMain.handle('suite:canalInicial', () => null);
  ipcMain.handle('suite:abrir', () => 'no disponible');
  ipcMain.handle('suite:archivados', () => []);
  ipcMain.handle('suite:archivar', () => []);
}
process.env.CAPLIS_GEN = process.env.CAPLIS_GEN || path.join(__dirname, 'generado');

const DATA = () => app.getPath('userData');
const CACHE = () => { const d = path.join(DATA(), 'cache'); fs.mkdirSync(d, { recursive: true }); return d; };
const GENERATED = () => { const d = path.join(app.getPath('videos'), 'Noctcut'); fs.mkdirSync(d, { recursive: true }); return d; };

// --- Puente Claude Code <-> Noctcut ---
const BRIDGE = path.join(__dirname, 'bridge');
const INBOX = path.join(BRIDGE, 'inbox.json');
const STATE = path.join(BRIDGE, 'state.json');
fs.mkdirSync(BRIDGE, { recursive: true });

let win;
let currentJob = null;
let lastInbox = '';

// Carpeta de proyectos: NOCTCUT_PROJECTS, o «proyectos» junto al programa si ya existe (instalación del autor), o
// Documentos\Noctcut\Proyectos (lo normal al descargarlo: el programa puede estar en una carpeta de solo lectura).
let PROJECTS_DIR = null;
const PROJECTS = () => {
  if (!PROJECTS_DIR) {
    const local = path.join(__dirname, 'proyectos');
    PROJECTS_DIR = process.env.NOCTCUT_PROJECTS || (!SOLO || fs.existsSync(local) ? local : path.join(app.getPath('documents'), 'Noctcut', 'Proyectos'));
  }
  fs.mkdirSync(PROJECTS_DIR, { recursive: true }); return PROJECTS_DIR;
};

function createWindow() {
  // Modo prueba (CAPLIS_OFFSCREEN=1): ventana fuera de la pantalla y sin robar el foco, para que Claude pruebe sin molestar.
  const off = process.env.CAPLIS_OFFSCREEN === '1';
  win = new BrowserWindow({
    ...(off ? { x: -6000, y: 0, show: false, focusable: true, skipTaskbar: true } : {}),
    width: 1560,
    height: 940,
    minWidth: 1080,
    minHeight: 660,
    backgroundColor: '#0a0708',
    title: 'Noctcut',
    icon: path.join(__dirname, 'renderer', 'icon.png'),
    frame: false,
    titleBarStyle: 'hidden',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: false },
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  if (process.env.CAPLIS_DEBUG) win.webContents.on('console-message', (_e, level, msg, line, src) => { if (level >= 2) console.log('[renderer]', msg, src ? path.basename(src) + ':' + line : ''); });
  if (off) win.once('ready-to-show', () => win.showInactive());
  win.on('maximize', () => send('win:state', { maximized: true }));
  win.on('unmaximize', () => send('win:state', { maximized: false }));
  win.on('enter-full-screen', () => send('win:state', { fullscreen: true }));
  win.on('leave-full-screen', () => send('win:state', { fullscreen: false }));
}

const send = (ch, payload) => win && !win.isDestroyed() && win.webContents.send(ch, payload);
const fileUrl = (p) => pathToFileURL(p).href;

ipcMain.handle('dialog:openMedia', async (_e, o = {}) => {
  const r = await dialog.showOpenDialog(win, {
    title: (o && o.audio) ? 'Elige música o sonido (MP3, WAV…)' : 'Importar medios',
    properties: ['openFile', 'multiSelections'],
    filters: [
      ...((o && o.audio) ? [{ name: 'Música y sonidos', extensions: ['mp3', 'wav', 'm4a', 'aac', 'flac', 'ogg', 'opus'] }] : []),
      { name: 'Medios', extensions: ['mp4', 'mov', 'mkv', 'webm', 'avi', 'm4v', 'mp3', 'wav', 'm4a', 'aac', 'flac', 'ogg', 'opus', 'png', 'jpg', 'jpeg', 'webp'] },
      { name: 'Todos', extensions: ['*'] },
    ],
  });
  return r.canceled ? [] : r.filePaths;
});

ipcMain.handle('media:import', async (_e, file) => {
  const info = await ff.probe(file);
  info.url = fileUrl(file);
  try {
    if (info.hasVideo) info.thumb = fileUrl(await ff.thumbnail(file, info.kind === 'image' ? 0 : Math.min(1, info.duration / 3), CACHE()));
  } catch {}
  try { if (info.hasAudio) info.wave = fileUrl(await ff.waveform(file, CACHE())); } catch {}
  return info;
});

// Qué archivos de un proyecto ya no están donde estaban (movidos o borrados)
ipcMain.handle('media:missing', (_e, paths) => (paths || []).filter((p) => { try { return !fs.existsSync(p); } catch { return true; } }));

// Ritmo de una música (BPM y golpes) para montar al ritmo
ipcMain.handle('media:scenes', (_e, { file, from, dur }) => require('./lib/scenes').scenes(file, from || 0, dur || 0, { onProgress: (p) => send('job:progress', { kind: 'scenes', p, label: 'Buscando cambios de escena' }) }));
ipcMain.handle('media:audioKind', (_e, { file, dur }) => require('./lib/highlights').audioKind(file, dur || 0).catch(() => null));
ipcMain.handle('media:autolight', (_e, { file, from, dur, isImage }) => require('./lib/autolight').autolight(file, from || 0, dur || 0, !!isImage));
ipcMain.handle('media:autocrop', (_e, { file, from, dur, sw, sh, w, h }) => require('./lib/autocrop').autocrop(file, from || 0, dur || 0, sw, sh, w, h));
ipcMain.handle('media:highlights', (_e, { file, from, dur, target, motion }) => require('./lib/highlights').highlights(file, from || 0, dur || 0, { target: target || 30, seg: 3, motion: !!motion, onProgress: (p) => send('job:progress', { kind: 'highlights', p, label: motion ? 'Buscando los momentos con más movimiento' : 'Escuchando los mejores momentos' }) }));
ipcMain.handle('media:beats', (_e, { file, from, dur }) => require('./lib/beats').beats(file, from || 0, dur || 0));

// Copia ligera (H.264 720p) solo para la vista previa, cuando este PC no sabe reproducir el original (HEVC sin
// decodificador, ProRes, AVI antiguos...). El MP4 final se hace siempre con el archivo original.
ipcMain.handle('media:proxy', async (_e, file) => {
  const out = path.join(CACHE(), `proxy-${ff.hashName(file)}.mp4`);
  if (fs.existsSync(out) && fs.statSync(out).size > 0) return fileUrl(out);
  const info = await ff.probe(file);
  const tmp = out + '.part.mp4';
  await ff.runWithProgress(['-y', '-i', file, '-map', '0:v:0', '-map', '0:a:0?', '-vf', 'scale=-2:min(720\\,ih)', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '26', '-pix_fmt', 'yuv420p', '-g', '15', '-c:a', 'aac', '-b:a', '128k', tmp],
    info.duration || 1, (p) => send('job:progress', { kind: 'proxy', p, label: 'Preparando la vista previa' }));
  fs.renameSync(tmp, out);
  return fileUrl(out);
});

// Tu equipo: qué componentes hay y cómo instalar los que faltan (ffmpeg, Python, subtítulos, voces)
const systemLib = require('./lib/system');
ipcMain.handle('system:check', () => systemLib.check());
ipcMain.handle('system:install', async (_e, component) => {
  const ctrl = new AbortController(); currentJob = ctrl;
  try { return await systemLib.install(component, (p, label) => send('job:progress', { kind: 'install', p, label }), ctrl.signal); }
  finally { currentJob = null; }
});
ipcMain.handle('app:relaunch', () => { app.relaunch(); app.exit(0); });
ipcMain.handle('shell:external', (_e, url) => { if (/^https:\/\//.test(String(url))) shell.openExternal(url); return true; });

// Silencios de un tramo de audio (para «Quitar silencios»): [{ s, e }] en segundos del archivo.
ipcMain.handle('media:silences', async (_e, { file, from = 0, to, noise = -35, min = 0.45 }) => {
  const dur = Math.max(0.1, (to ?? 1e6) - from);
  const { err } = await ff.run(ff.FFMPEG, ['-hide_banner', '-nostats', '-ss', String(from), '-t', String(dur), '-i', file, '-vn', '-af', `silencedetect=n=${noise}dB:d=${min}`, '-f', 'null', '-']);
  const out = []; let cur = null;
  for (const line of err.split(/\r?\n/)) {
    let m = line.match(/silence_start: (-?[\d.]+)/); if (m) { cur = { s: from + Math.max(0, +m[1]) }; continue; }
    m = line.match(/silence_end: ([\d.]+)/); if (m && cur) { cur.e = from + +m[1]; out.push(cur); cur = null; }
  }
  if (cur) out.push({ s: cur.s, e: from + dur }); // silencio hasta el final del tramo
  return out;
});
// Un fotograma del archivo original (para «Congelar imagen»)
ipcMain.handle('media:grabFrame', async (_e, { file, t }) => {
  const dir = path.join(GENERATED(), 'fotogramas'); fs.mkdirSync(dir, { recursive: true });
  const out = path.join(dir, `${path.basename(file).replace(/\.[^.]+$/, '')} - ${t.toFixed(2)}s.png`);
  try { fs.unlinkSync(out); } catch {}
  await ff.run(ff.FFMPEG, ['-y', '-v', 'error', ...(t > 0 ? ['-ss', String(t)] : []), '-i', file, '-frames:v', '1', out]);
  if (!fs.existsSync(out)) throw new Error('No hay fotograma en ' + t.toFixed(2).replace('.', ',') + ' s (pasado el final del vídeo)');
  return out;
});
// Exportar el fotograma del cursor tal y como sale en el MP4 (textos, looks y subtítulos incluidos)
ipcMain.handle('export:frame', async (_e, { project, t }) => {
  const r = await dialog.showSaveDialog(win, {
    title: 'Guardar fotograma',
    defaultPath: path.join(app.getPath('pictures'), `${(project.name || 'Noctcut').replace(/[^\p{L}\p{N} _-]/gu, '')} - ${t.toFixed(1)}s.png`),
    filters: [{ name: 'Imagen PNG', extensions: ['png'] }, { name: 'Imagen JPG', extensions: ['jpg'] }],
  });
  if (r.canceled || !r.filePath) return { canceled: true };
  await renderLib.renderProject(project, r.filePath, { videoOnly: true, frameAt: t, frameWidth: (project.settings && project.settings.width) || 1920 });
  return { path: r.filePath };
});

// Grabación de voz desde el micrófono (pestaña Narrar)
ipcMain.handle('rec:save', async (_e, { data, ext }) => {
  const dir = path.join(GENERATED(), 'grabaciones'); fs.mkdirSync(dir, { recursive: true });
  const d = new Date(), z = (n) => String(n).padStart(2, '0');
  const f = path.join(dir, `Voz ${d.getFullYear()}${z(d.getMonth() + 1)}${z(d.getDate())}-${z(d.getHours())}${z(d.getMinutes())}${z(d.getSeconds())}.${ext === 'wav' ? 'wav' : 'webm'}`);
  fs.writeFileSync(f, Buffer.from(data));
  if (ext === 'wav') return f;
  // el WebM de MediaRecorder no lleva duración: se pasa a M4A (AAC) para que todo lo lea bien
  const m4a = f.replace(/\.webm$/, '.m4a');
  try { await ff.run(ff.FFMPEG, ['-y', '-v', 'error', '-i', f, '-ac', '1', '-ar', '48000', '-c:a', 'aac', '-b:a', '192k', m4a]); fs.unlinkSync(f); return m4a; }
  catch { return f; }
});
ipcMain.handle('enhance:available', () => enhance.available());
ipcMain.handle('enhance:run', async (_e, { file, mode, level, loudness }) => {
  const res = await enhance.enhance(file, path.join(GENERATED(), 'voz mejorada'), { mode, level, loudness },
    (p, label) => send('job:progress', { kind: 'enhance', p, label }));
  return res;
});

// Subtítulos automáticos (faster-whisper local)
ipcMain.handle('subs:available', () => subtitles.available());
ipcMain.handle('subs:transcribe', async (_e, { file, model, lang, project, maxchars, prompt }) => {
  if (project) { // todo el montaje: primero su sonido, con los tiempos de la línea de tiempo
    const wav = path.join(CACHE(), `montaje-${Date.now()}.wav`);
    await renderLib.renderAudioMix(project, wav, (p) => send('job:progress', { kind: 'subs', p: p * 0.15, label: 'Preparando el audio del montaje' }));
    const ctrl = new AbortController(); currentJob = ctrl;
    try { return await subtitles.transcribe(wav, { model, lang, maxchars, prompt, signal: ctrl.signal, onProgress: (p, label) => send('job:progress', { kind: 'subs', p: 0.15 + p * 0.85, label: label || 'Escuchando y escribiendo' }) }); }
    finally { currentJob = null; try { fs.unlinkSync(wav); } catch {} }
  }
  const ctrl = new AbortController(); currentJob = ctrl;
  try { return await subtitles.transcribe(file, { model, lang, maxchars, signal: ctrl.signal, onProgress: (p, label) => send('job:progress', { kind: 'subs', p, label: label || 'Escuchando y escribiendo' }) }); }
  finally { currentJob = null; }
});

ipcMain.handle('text:save', async (_e, { text, name, srt }) => {
  const r = await dialog.showSaveDialog(win, {
    title: 'Guardar transcripción',
    defaultPath: path.join(app.getPath('documents'), (name || 'transcripcion') + (srt ? '.srt' : '.txt')),
    filters: srt ? [{ name: 'Subtítulos SRT (YouTube, otros editores)', extensions: ['srt'] }, { name: 'Texto', extensions: ['txt'] }] : [{ name: 'Texto', extensions: ['txt'] }, { name: 'Subtítulos SRT', extensions: ['srt'] }],
  });
  if (r.canceled || !r.filePath) return { canceled: true };
  fs.writeFileSync(r.filePath, srt && /\.srt$/i.test(r.filePath) ? '\ufeff' + require('./lib/subtitles').toSrt(srt) : text, 'utf8');
  return { path: r.filePath };
});

// Biblioteca de audio (Audio para Videos)
// Ajustes del usuario (userData/ajustes.json): carpetas de sonidos propias, etc.
const SETTINGS = () => path.join(DATA(), 'ajustes.json');
const readSettings = () => { try { return JSON.parse(fs.readFileSync(SETTINGS(), 'utf8')) || {}; } catch { return {}; } };
const writeSettings = (patch) => { const s = { ...readSettings(), ...patch }; fs.mkdirSync(DATA(), { recursive: true }); fs.writeFileSync(SETTINGS(), JSON.stringify(s, null, 1)); return s; };
ipcMain.handle('audiolib:list', () => audiolib.library(readSettings().audioRoots || []));
ipcMain.handle('audiolib:addRoot', async () => {
  const r = await dialog.showOpenDialog(win, { title: 'Carpeta con tus sonidos o música', properties: ['openDirectory'] });
  if (r.canceled || !r.filePaths[0]) return null;
  const roots = [...new Set([...(readSettings().audioRoots || []), r.filePaths[0]])];
  writeSettings({ audioRoots: roots }); return roots;
});
ipcMain.handle('audiolib:removeRoot', (_e, dir) => writeSettings({ audioRoots: (readSettings().audioRoots || []).filter((d) => d !== dir) }).audioRoots);
ipcMain.handle('audiolib:usage', () => audiolib.usage(PROJECTS()));
ipcMain.handle('audiolib:url', (_e, p) => fileUrl(p));

ipcMain.handle('tts:engines', () => tts.listEngines());
ipcMain.handle('tts:voices', (_e, engine) => tts.listVoices(engine));
// "Narrar yo": tomas del usuario leyendo el guion tramo a tramo
const selfnarr = require('./lib/selfnarr');
ipcMain.handle('narr:saveTake', (_e, { project, index, data }) => selfnarr.saveTake(GENERATED(), project, index, data));
ipcMain.handle('narr:process', (_e, { project, plan }) => selfnarr.processTakes(GENERATED(), project, plan,
  (p, label) => send('job:progress', { kind: 'narr', p, label })));
ipcMain.handle('narr:clone', (_e, { project, frag }) => selfnarr.cloneFragment(GENERATED(), project, frag,
  (p, label) => send('job:progress', { kind: 'narr', p, label })));
ipcMain.handle('tts:speak', async (_e, req) => { // se puede cancelar (la voz clonada tarda)
  const ctrl = new AbortController(); currentJob = ctrl;
  try { return await tts.speak(req, path.join(GENERATED(), 'narraciones'), (p, label) => send('job:progress', { kind: 'tts', p, label }), ctrl.signal); }
  finally { currentJob = null; }
});

ipcMain.handle('export:run', async (_e, { project, quality }) => {
  const r = await dialog.showSaveDialog(win, {
    title: 'Guardar el vídeo (MP4)',
    defaultPath: path.join(app.getPath('videos'), `${project.name || 'Noctcut'}.mp4`),
    filters: [{ name: 'Video MP4', extensions: ['mp4'] }],
  });
  if (r.canceled || !r.filePath) return { canceled: true };
  const ctrl = new AbortController();
  currentJob = ctrl;
  try {
    // mismo render que el conector (textos automáticos del carrusel y ajuste de líneas incluidos)
    await renderLib.renderProject(project, r.filePath, { quality }, (p) => send('job:progress', { kind: 'export', p, label: 'Exportando' }), ctrl.signal);
  } finally { currentJob = null; }
  return { path: r.filePath };
});

// ---------- Aprobar → Noctplan: exporta el paquete (MP4 alta + portada + textos) y agenda/actualiza la pieza en Noctplan
function noctplanScript() {
  const cands = [path.join(__dirname, '..', 'Noctplan', 'planificalis.py'), path.join(app.getPath('desktop'), 'Noctplan', 'planificalis.py'),
    path.join(app.getPath('home'), 'OneDrive', 'Desktop', 'Noctplan', 'planificalis.py')];
  return cands.find((c) => fs.existsSync(c)) || null;
}
ipcMain.handle('noctplan:approve', async (_e, { project, filePath, canal }) => {
  const v = project.viralis || {};
  let cid = String(v.canal || canal || '').toLowerCase().replace(/[^a-z]/g, '');
  if (cid === 'axoloco') cid = 'solrak'; // AXOLOCO archivado (28/11/2026): sus vídeos de Roblox se publican en Solrak
  if (!cid || cid === 'otros') return { ok: false, error: 'El proyecto no tiene canal: elígelo en la barra de arriba.' };
  const script = noctplanScript();
  if (!script) return { ok: false, error: 'No encuentro Noctplan (Desktop\\Noctplan\\planificalis.py).' };
  const dir = outBase(project, 'publicar');
  const ctrl = new AbortController(); currentJob = ctrl;
  let made;
  try { made = await publishLib.packageProject(project, dir, { video: 'auto', quality: 'alta', onProgress: (p, label) => send('job:progress', { kind: 'package', p, label: label || 'Aprobando' }) }); }
  finally { currentJob = null; }
  const pub = project.publicacion || {};
  const entrada = {
    canal: cid, tipo: project.carousel ? 'carrusel' : 'video', estado: 'listo', origen: 'noctcut', autosubir: !project.carousel, // aprobado = se publica PÚBLICO en su día y hora
    ...(v.run && v.n ? { run: v.run, n: v.n } : {}),
    caplis: filePath || undefined, mp4: made.video, portada: made.portada, carpeta: dir,
    titulo: pub.titulo || project.name, descripcion: pub.descripcion, hashtags: pub.hashtags, titulos_alt: pub.alternativas,
    texto_portada: pub.texto_portada, version_mp4: project.version || undefined,
    ...(() => { const c = pub.cuando_publicar || {}; const f = String(c.fecha || '').slice(0, 10), h = String(c.hora || pub.hora || '').slice(0, 5);
      return { ...(/^\d{4}-\d{2}-\d{2}$/.test(f) ? { fecha: f } : {}), ...(/^\d{2}:\d{2}$/.test(h) ? { hora: h } : {}) }; })(), ...(pub.para_ninos != null ? { para_ninos: !!pub.para_ninos } : {}), // «hecho para niños» solo si el paquete lo dice
  };
  const f = path.join(dir, 'aprobado_noctplan.json');
  fs.writeFileSync(f, JSON.stringify(entrada, null, 1), 'utf8');
  const r = require('child_process').spawnSync('python', ['-X', 'utf8', script, 'agendar', '--json', f], { encoding: 'utf8', windowsHide: true, cwd: path.dirname(script) });
  // Noctplan imprime el JSON con sangría (varias líneas): se lee entero, y si hay líneas de log antes, desde la primera «{»
  const out = String(r.stdout || '').trim();
  let res = {}; try { res = JSON.parse(out); } catch { try { res = JSON.parse(out.slice(out.search(/^\{/m))); } catch {} }
  return res.ok ? { ...res, mp4: made.video, carpeta: dir } : { ok: false, error: String(res.error || r.stderr || 'Noctplan no respondió').slice(0, 300), carpeta: dir };
});

// ---------- Carrusel, publicación y operaciones (las mismas que usa Claude con el conector) ----------
ipcMain.handle('ops:apply', async (_e, { project, ops }) => applyOps(project, ops));
ipcMain.handle('carousel:meta', () => ({ layouts: carouselLib.LAYOUTS, channels: Object.fromEntries(Object.entries(channelsLib.CHANNELS).map(([k, v]) => [k, v.name])) }));
const outBase = (project, sub) => {
  const v = project.viralis || {};
  const base = v.carpeta && fs.existsSync(v.carpeta) ? v.carpeta : path.join(GENERATED(), (project.name || 'Noctcut').replace(/[^\p{L}\p{N} _-]/gu, '').trim() || 'Noctcut');
  return path.join(base, sub);
};
async function pickDir(title, def) {
  const r = await dialog.showOpenDialog(win, { title, defaultPath: def, properties: ['openDirectory', 'createDirectory'] });
  return r.canceled || !r.filePaths[0] ? null : r.filePaths[0];
}
ipcMain.handle('carousel:export', async (_e, { project, format, ask }) => {
  let dir = outBase(project, 'carrusel');
  if (ask) { const d = await pickDir('Carpeta para las imágenes del carrusel', path.dirname(dir)); if (!d) return { canceled: true }; dir = path.join(d, 'carrusel'); }
  const r = await carouselLib.exportSlides(project, dir, { format, onProgress: (p, label) => send('job:progress', { kind: 'carousel', p, label }) });
  return { ...r, dir };
});
ipcMain.handle('publish:package', async (_e, { project, video, ask }) => {
  let dir = outBase(project, 'publicar');
  if (ask) { const d = await pickDir('Carpeta para el paquete de subida', path.dirname(dir)); if (!d) return { canceled: true }; dir = path.join(d, 'publicar'); }
  const ctrl = new AbortController(); currentJob = ctrl;
  try { return await publishLib.packageProject(project, dir, { video, onProgress: (p, label) => send('job:progress', { kind: 'package', p, label }) }); }
  finally { currentJob = null; }
});
ipcMain.handle('publish:lint', (_e, { project }) => require('./lib/lint').lint(project, {}));
ipcMain.handle('publish:importJson', async () => {
  const r = await dialog.showOpenDialog(win, { title: 'publicacion.json de Noctguion', filters: [{ name: 'JSON', extensions: ['json'] }], properties: ['openFile'] });
  if (r.canceled || !r.filePaths[0]) return null;
  return r.filePaths[0];
});
ipcMain.handle('clipboard:write', (_e, text) => { require('electron').clipboard.writeText(String(text || '')); return true; });
ipcMain.handle('shell:open', (_e, p) => shell.openPath(p));
ipcMain.handle('job:cancel', () => { if (currentJob) currentJob.abort(); return true; });

ipcMain.handle('project:save', async (_e, { project, filePath }) => {
  let target = filePath;
  if (!target) {
    const r = await dialog.showSaveDialog(win, {
      title: 'Guardar proyecto',
      defaultPath: path.join(app.getPath('documents'), `${project.name || 'Proyecto'}.caplis`),
      filters: [{ name: 'Proyecto Noctcut', extensions: ['caplis'] }],
    });
    if (r.canceled) return null;
    target = r.filePath;
  }
  fs.writeFileSync(target, JSON.stringify(project, null, 2), 'utf8');
  return target;
});
ipcMain.handle('project:open', async () => {
  const r = await dialog.showOpenDialog(win, { title: 'Abrir proyecto', filters: [{ name: 'Proyecto Noctcut', extensions: ['caplis'] }], properties: ['openFile'] });
  if (r.canceled) return null;
  return { filePath: r.filePaths[0], project: JSON.parse(fs.readFileSync(r.filePaths[0], 'utf8')) };
});
ipcMain.handle('shell:show', (_e, p) => shell.showItemInFolder(p));
ipcMain.handle('util:fileUrl', (_e, p) => fileUrl(p));

// Controles de ventana (barra de titulo propia)
ipcMain.handle('win:minimize', () => win && win.minimize());
ipcMain.handle('win:maximize', () => { if (!win) return; win.isMaximized() ? win.unmaximize() : win.maximize(); });
ipcMain.handle('win:close', () => win && win.close());
ipcMain.handle('win:fullscreen', (_e, on) => { if (win) win.setFullScreen(on != null ? on : !win.isFullScreen()); return win ? win.isFullScreen() : false; });
ipcMain.handle('win:isMaximized', () => win ? win.isMaximized() : false);

// Proyectos guardados
// Duración real del montaje (las transiciones solapan clips): mismo cálculo que el editor y la exportación.
function foldedDuration(video) {
  let acc = 0;
  (video || []).forEach((c, i) => {
    const d = (c.out - c.in) / (c.speed || 1); let td = 0;
    if (i > 0 && c.transition && c.transition.type && c.transition.type !== 'none') { td = Math.min(c.transition.dur || 0.5, d - 0.05, acc - 0.05); if (td <= 0.02) td = 0; }
    acc = acc - td + d;
  });
  return acc;
}
ipcMain.handle('projects:list', async () => {
  const dir = PROJECTS();
  const list = await Promise.all(fs.readdirSync(dir).filter((f) => f.endsWith('.caplis')).map(async (f) => {
    const full = path.join(dir, f);
    let project = {}; try { project = JSON.parse(fs.readFileSync(full, 'utf8')); } catch {}
    const st = fs.statSync(full);
    // Miniatura: fotograma del primer clip de vídeo (en caché)
    let thumb = null;
    const first = (project.video || [])[0]; const m = first && project.media && project.media[first.mediaId];
    if (m && fs.existsSync(m.path)) {
      try { thumb = fileUrl(await ff.thumbnail(m.path, m.kind === 'image' ? 0 : Math.min((first.in || 0) + 1, Math.max(0, (m.duration || 1) - 0.1)), CACHE())); } catch {}
    }
    let nVersions = 0; try { nVersions = versions.list(full).length; } catch {}
    return { filePath: full, name: project.name || f.replace(/\.caplis$/, ''), modified: st.mtimeMs, versions: nVersions, version: project.version || null, viralis: !!project.viralis, canal: channelsLib.projectChannel(project, full), carousel: project.carousel ? project.carousel.platform : null, clips: (project.video || []).length, audioClips: (project.audioLanes || []).flat().length, duration: foldedDuration(project.video), thumb };
  }));
  return list.sort((a, b) => b.modified - a.modified);
});
ipcMain.handle('projects:open', (_e, filePath) => ({ filePath, project: JSON.parse(fs.readFileSync(filePath, 'utf8')) }));
ipcMain.handle('projects:saveAs', (_e, { project, name, prevPath, rename }) => {
  const safe = (name || project.name || 'Proyecto').replace(/[^\p{L}\p{N} _-]/gu, '').trim() || 'Proyecto';
  // Un proyecto abierto desde otra carpeta (p. ej. de Noctguion) se sigue guardando en su sitio.
  // Un proyecto abierto se guarda SIEMPRE en su archivo; solo al renombrarlo pasa a <carpeta>/<nombre nuevo>.caplis.
  let full = prevPath && fs.existsSync(path.dirname(prevPath)) ? prevPath : path.join(PROJECTS(), safe + '.caplis');
  if (rename && prevPath) {
    full = path.join(path.dirname(prevPath), safe + '.caplis');
    if (full !== prevPath && fs.existsSync(full)) full = path.join(path.dirname(prevPath), safe + ' (' + Date.now().toString(36) + ').caplis');
  } else if (!prevPath && fs.existsSync(full)) {
    full = path.join(PROJECTS(), safe + ' (' + Date.now().toString(36) + ').caplis'); // nunca pisa otro proyecto
  }
  if (prevPath && prevPath !== full && fs.existsSync(prevPath)) { try { versions.rename(prevPath, full); } catch {} }
  fs.writeFileSync(full, JSON.stringify({ ...project, name: project.name || safe }, null, 2), 'utf8');
  return full;
});
ipcMain.handle('projects:delete', (_e, filePath) => { try { if (path.dirname(filePath) === PROJECTS()) fs.unlinkSync(filePath); return true; } catch { return false; } });

// Repertorio (looks, transiciones, efectos…) y versiones del proyecto
ipcMain.handle('catalog:get', () => ({ ...catalogLib.catalog(), _raw: { LOOKS: catalogLib.LOOKS, ADJUST: catalogLib.ADJUST, MOTIONS: catalogLib.MOTIONS, IMPACTS: catalogLib.IMPACTS, TRANSITIONS: catalogLib.TRANSITIONS, AUDIO_FX: catalogLib.AUDIO_FX, TEXT_TEMPLATES: catalogLib.TEXT_TEMPLATES, TEXT_ANIMS: catalogLib.TEXT_ANIMS, FONTS: catalogLib.FONTS } }));
ipcMain.handle('versions:list', (_e, file) => { try { return file ? versions.list(file) : []; } catch { return []; } });
ipcMain.handle('versions:get', (_e, file, v) => versions.get(file, v));
ipcMain.handle('versions:commit', (_e, { file, project, message, author }) => {
  if (!file) return null;
  const e = versions.commit(file, project, { author: author || 'usuario', message: message || 'Versión guardada a mano' });
  return e;
});
ipcMain.handle('versions:revert', (_e, file, v) => {
  versions.commitPendingFromDisk(file);
  return versions.revert(file, v, { author: 'usuario' });
});

// El renderer informa de su estado actual; lo publicamos para que el conector lo lea.
ipcMain.handle('bridge:state', (_e, st) => {
  try { fs.writeFileSync(STATE, JSON.stringify({ ...st, ts: Date.now(), running: true }, null, 2)); } catch {}
});
ipcMain.handle('bridge:notify', (_e, msg) => { if (win) win.focus(); return true; });

// Procesa una orden dejada por Claude Code en bridge/inbox.json.
function processInbox() {
  let raw;
  try { raw = fs.readFileSync(INBOX, 'utf8'); } catch { return; }
  if (!raw || raw === lastInbox) return;
  lastInbox = raw;
  let cmd;
  try { cmd = JSON.parse(raw); } catch { return; }
  if (!cmd || !cmd.action) return;
  if (cmd.action === 'load') {
    let project = cmd.project;
    try { if (!project && cmd.file) project = JSON.parse(fs.readFileSync(cmd.file, 'utf8')); } catch (e) { return; }
    if (project) send('bridge:load', { project, filePath: cmd.file || null, autoplay: !!cmd.autoplay, seek: cmd.seek, from: 'claude' });
  } else if (cmd.action === 'reload') {
    // Claude cambió un proyecto: la app lo recarga en vivo (conservando cursor y vista si es el que está abierto).
    let project = cmd.project;
    try { if (!project && cmd.file) project = JSON.parse(fs.readFileSync(cmd.file, 'utf8')); } catch (e) { return; }
    if (project) send('bridge:load', { project, filePath: cmd.file || null, reload: true, version: cmd.version, message: cmd.message || '', author: cmd.author || 'claude', seek: cmd.seek, autoplay: !!cmd.autoplay, from: 'claude' });
  } else if (cmd.action === 'control') {
    send('bridge:control', cmd);
  } else if (cmd.action === 'toast') {
    send('bridge:toast', { message: cmd.message || '', err: !!cmd.err, link: cmd.link || null });
  } else if (cmd.action === 'shot') {
    // Captura de la ventana (para que Claude compruebe la interfaz sin tocar la pantalla).
    if (win) win.webContents.capturePage().then((img) => { try { fs.writeFileSync(cmd.file, img.toPNG()); } catch {} }).catch(() => {});
  } else if (cmd.action === 'focus') {
    if (win) { win.show(); win.focus(); }
  }
}
function watchBridge() {
  try { fs.writeFileSync(STATE, JSON.stringify({ running: true, ts: Date.now() }, null, 2)); } catch {}
  try { fs.watch(BRIDGE, { persistent: false }, (_ev, f) => { if (f === 'inbox.json') setTimeout(processInbox, 60); }); } catch {}
  setInterval(processInbox, 1000); // respaldo por si fs.watch no dispara (OneDrive)
  processInbox();
}

app.whenReady().then(() => { createWindow(); watchBridge(); });
app.on('will-quit', () => tts.stopServers()); // apaga el motor de voz si lo encendió Noctcut
app.on('window-all-closed', () => { try { fs.writeFileSync(STATE, JSON.stringify({ running: false, ts: Date.now() })); } catch {}; app.quit(); });
