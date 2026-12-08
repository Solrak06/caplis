const { contextBridge, ipcRenderer, webUtils } = require('electron');

let MODE = { solo: true, version: '' };
try { MODE = ipcRenderer.sendSync('app:mode') || MODE; } catch {}

contextBridge.exposeInMainWorld('caplis', {
  mode: MODE, // { solo: sin Noctguion/Noctplan ni canales, version }
  systemCheck: () => ipcRenderer.invoke('system:check'),
  systemInstall: (component) => ipcRenderer.invoke('system:install', component),
  relaunch: () => ipcRenderer.invoke('app:relaunch'),
  openExternal: (url) => ipcRenderer.invoke('shell:external', url),
  silences: (req) => ipcRenderer.invoke('media:silences', req),
  saveRecording: (data, ext) => ipcRenderer.invoke('rec:save', { data, ext }),
  grabFrame: (file, t) => ipcRenderer.invoke('media:grabFrame', { file, t }),
  missingMedia: (paths) => ipcRenderer.invoke('media:missing', paths),
  beats: (file, from, dur) => ipcRenderer.invoke('media:beats', { file, from, dur }),
  scenes: (file, from, dur) => ipcRenderer.invoke('media:scenes', { file, from, dur }),
  audioKind: (file, dur) => ipcRenderer.invoke('media:audioKind', { file, dur }),
  autolight: (file, from, dur, isImage) => ipcRenderer.invoke('media:autolight', { file, from, dur, isImage }),
  autocrop: (file, from, dur, sw, sh, w, h) => ipcRenderer.invoke('media:autocrop', { file, from, dur, sw, sh, w, h }),
  highlights: (file, from, dur, target, motion) => ipcRenderer.invoke('media:highlights', { file, from, dur, target, motion }),
  makeProxy: (file) => ipcRenderer.invoke('media:proxy', file),
  exportFrame: (project, t) => ipcRenderer.invoke('export:frame', { project, t }),
  openMedia: (o) => ipcRenderer.invoke('dialog:openMedia', o || {}),
  importMedia: (file) => ipcRenderer.invoke('media:import', file),
  pathForFile: (f) => webUtils.getPathForFile(f),
  enhanceAvailable: () => ipcRenderer.invoke('enhance:available'),
  enhance: (opts) => ipcRenderer.invoke('enhance:run', opts),
  ttsEngines: () => ipcRenderer.invoke('tts:engines'),
  ttsVoices: (engine) => ipcRenderer.invoke('tts:voices', engine),
  ttsSpeak: (req) => ipcRenderer.invoke('tts:speak', req),
  narrSaveTake: (req) => ipcRenderer.invoke('narr:saveTake', req),
  narrProcess: (req) => ipcRenderer.invoke('narr:process', req),
  narrClone: (req) => ipcRenderer.invoke('narr:clone', req),
  exportVideo: (project, quality) => ipcRenderer.invoke('export:run', { project, quality }),
  approveToNoctplan: (project, filePath, canal) => ipcRenderer.invoke('noctplan:approve', { project, filePath, canal }),
  cancelJob: () => ipcRenderer.invoke('job:cancel'),
  saveProject: (project, filePath) => ipcRenderer.invoke('project:save', { project, filePath }),
  openProject: () => ipcRenderer.invoke('project:open'),
  showInFolder: (p) => ipcRenderer.invoke('shell:show', p),
  fileUrl: (p) => ipcRenderer.invoke('util:fileUrl', p),
  onProgress: (cb) => ipcRenderer.on('job:progress', (_e, d) => cb(d)),
  // Puente Claude Code <-> Noctcut
  publishState: (st) => ipcRenderer.invoke('bridge:state', st),
  onBridgeLoad: (cb) => ipcRenderer.on('bridge:load', (_e, d) => cb(d)),
  onBridgeToast: (cb) => ipcRenderer.on('bridge:toast', (_e, d) => cb(d)),
  onBridgeControl: (cb) => ipcRenderer.on('bridge:control', (_e, d) => cb(d)),
  // Ventana
  winMinimize: () => ipcRenderer.invoke('win:minimize'),
  winMaximize: () => ipcRenderer.invoke('win:maximize'),
  winClose: () => ipcRenderer.invoke('win:close'),
  winFullscreen: (on) => ipcRenderer.invoke('win:fullscreen', on),
  winIsMaximized: () => ipcRenderer.invoke('win:isMaximized'),
  onWinState: (cb) => ipcRenderer.on('win:state', (_e, d) => cb(d)),
  // Proyectos
  listProjects: () => ipcRenderer.invoke('projects:list'),
  openProjectFile: (p) => ipcRenderer.invoke('projects:open', p),
  saveProjectAs: (project, name, prevPath, rename) => ipcRenderer.invoke('projects:saveAs', { project, name, prevPath, rename }),
  // Repertorio y versiones
  catalog: () => ipcRenderer.invoke('catalog:get'),
  versionsList: (file) => ipcRenderer.invoke('versions:list', file),
  versionsGet: (file, v) => ipcRenderer.invoke('versions:get', file, v),
  versionsCommit: (file, project, message) => ipcRenderer.invoke('versions:commit', { file, project, message }),
  versionsRevert: (file, v) => ipcRenderer.invoke('versions:revert', file, v),
  deleteProject: (p) => ipcRenderer.invoke('projects:delete', p),
  // Subtítulos
  subsAvailable: () => ipcRenderer.invoke('subs:available'),
  transcribe: (opts) => ipcRenderer.invoke('subs:transcribe', opts),
  // Biblioteca de audio
  audioLibrary: () => ipcRenderer.invoke('audiolib:list'),
  audioAddRoot: () => ipcRenderer.invoke('audiolib:addRoot'),
  audioRemoveRoot: (d) => ipcRenderer.invoke('audiolib:removeRoot', d),
  audioUsage: () => ipcRenderer.invoke('audiolib:usage'),
  audioUrl: (p) => ipcRenderer.invoke('audiolib:url', p),
  saveText: (text, name, srt) => ipcRenderer.invoke('text:save', { text, name, srt }),
  // Carrusel y publicación (mismas operaciones que el conector)
  applyOps: (project, ops) => ipcRenderer.invoke('ops:apply', { project, ops }),
  carouselMeta: () => ipcRenderer.invoke('carousel:meta'),
  carouselExport: (project, format, ask) => ipcRenderer.invoke('carousel:export', { project, format, ask }),
  publishPackage: (project, video, ask) => ipcRenderer.invoke('publish:package', { project, video, ask }),
  publishLint: (project) => ipcRenderer.invoke('publish:lint', { project }),
  publishImportJson: () => ipcRenderer.invoke('publish:importJson'),
  copyText: (text) => ipcRenderer.invoke('clipboard:write', text),
  openPath: (p) => ipcRenderer.invoke('shell:open', p),
  // Suite (barra común con Noctguion y Noctplan)
  suiteAbrir: (app, canal) => ipcRenderer.invoke('suite:abrir', app, canal),
  suiteCanalInicial: () => ipcRenderer.invoke('suite:canalInicial'),
  onSuiteCanal: (cb) => ipcRenderer.on('suite:canal', (_e, c) => cb(c)),
});

// Canales archivados de la suite (clic derecho en la barra de arriba): comunes a los 3 programas
contextBridge.exposeInMainWorld('suiteHost', {
  archivados: () => ipcRenderer.invoke('suite:archivados'),
  archivar: (canal, on) => ipcRenderer.invoke('suite:archivar', canal, on),
  onArchivados: (cb) => ipcRenderer.on('suite:archivados', (_e, l) => cb(l)),
});
