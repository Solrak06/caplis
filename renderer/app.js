// Noctcut - lógica del renderer. Sin dependencias externas.
import * as FX from './fx.js';
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const uid = () => Math.random().toString(36).slice(2, 10);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const icon = (name, cls = '') => `<svg class="ic ${cls}"><use href="#i-${name}"/></svg>`;
// Modo independiente (sin Noctguion/Noctplan/canales): el de cualquiera que lo descargue.
const SOLO = !!(window.caplis && caplis.mode && caplis.mode.solo);
if (SOLO) document.documentElement.classList.add('solo');
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// ---------- Estado ----------
const state = {
  name: 'Proyecto sin título',
  settings: { width: 1920, height: 1080, fps: 30, fit: 'contain' },
  media: {},            // id (ruta) -> info del archivo
  video: [],            // clips de la pista principal (en orden)
  audioLanes: [[], []], // pistas de audio: listas de clips con start
  texts: [],            // títulos / texto en pantalla
  captions: null,       // subtítulos { items, style, burn }
  narrationPlan: null,  // "Narrar yo": [{ id, start, end, text, emo, como, take, status }]
  fx: [],               // efectos de impacto en el tiempo { id, type, start, dur, intensity }
  sel: null,            // { kind:'video'|'audio'|'fx'|'text', lane, id }
  filePath: null,
  version: null,        // versión guardada actual (historial)
  viralis: null,        // origen en Noctguion (si el proyecto viene de allí)
  carousel: null,       // carrusel de imágenes { platform, slideDur, handle, counter, swipe, style… } (cada clip = diapositiva)
  publicacion: null,    // texto de publicación { titulo, descripcion, hashtags, portada_s… }
};
const SH = window.CaplisShared; // lib/shared.js: plataformas, textos automáticos del carrusel, textos pegados a su plano
let lastSpans = {};       // posición de cada clip en el último cambio (para que sus textos le sigan)
let CAT = null;          // repertorio (looks, transiciones, efectos…) desde lib/catalog.js
let previewingVersion = null; // viendo una versión antigua (sin guardar nada)
let PPS = 60;            // píxeles por segundo en la línea de tiempo
let playing = false, playT = 0, rafId = null, lastTick = 0, snap = true;
let previewVol = 1, previewMuted = false;
const history = []; let hIdx = -1;

const clipDur = (c) => (c.out - c.in) / (c.speed || 1);
// Posición de cada clip de vídeo en el tiempo. Con transición, el clip empieza antes y se solapa con el anterior
// (mismo cálculo que la exportación, para que vista previa y MP4 coincidan).
function videoLayout() {
  const items = []; let acc = 0;
  state.video.forEach((c, i) => {
    const d = clipDur(c); let td = 0;
    if (i > 0 && c.transition && c.transition.type && c.transition.type !== 'none') { td = Math.min(c.transition.dur || 0.5, d - 0.05, acc - 0.05); if (td <= 0.02) td = 0; }
    const start = acc - td; items.push({ c, start, d, td }); acc = start + d;
  });
  return { items, end: acc };
}
const videoDur = () => videoLayout().end;
const audioEnd = () => Math.max(0, ...state.audioLanes.flat().map((c) => c.start + (c.out - c.in)));
const totalDur = () => Math.max(videoDur(), audioEnd(), 0.001);
function videoStart(id) { const it = videoLayout().items.find((x) => x.c.id === id); return it ? it.start : 0; }
function clipAt(t) {
  let hit = null;
  for (const it of videoLayout().items) if (t >= it.start && t < it.start + it.d) hit = it; // en un solape gana el clip entrante
  return hit ? { c: hit.c, local: (t - hit.start) * (hit.c.speed || 1) + hit.c.in } : null;
}
const roleOf = (c) => c.role || (state.media[c.mediaId] && state.media[c.mediaId].isVoice ? 'voice' : 'sfx');

function fmt(t) {
  t = Math.max(0, t);
  const m = Math.floor(t / 60), s = Math.floor(t % 60), cs = Math.floor((t * 100) % 100);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}
// Instante con décimas («0:01,5») y duración corta en segundos («1,5 s»): para avisos donde 0:01 confunde
function fmtT(t) { t = isFinite(t) ? t : 0; if (t >= 3600) return fmtShort(t); const tt = Math.round(Math.max(0, t) * 10), S = Math.floor(tt / 10); return Math.floor(S / 60) + ':' + String(S % 60).padStart(2, '0') + ',' + (tt % 10); }
function fmtDur(d) { d = isFinite(d) ? d : 0; return d < 60 ? String(Math.round(d * 10) / 10).replace('.', ',') + ' s' : fmtShort(d); }
function fmtLen(d) { d = isFinite(d) ? d : 0; return d < 10 ? fmtDur(d) : fmtShort(Math.round(d)); } // duraciones: redondeadas (4,99 s no es «0:04»); fmtShort trunca y es para posiciones
function fmtShort(t) {
  t = Math.max(0, t); const h = Math.floor(t / 3600), m = Math.floor(t % 3600 / 60), s = Math.floor(t % 60);
  return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(s).padStart(2, '0');
}

// ---------- Historial ----------
function snapshot(noSave) {
  syncPipAudio(); relint();
  // los textos pegados a un plano (t.clip) lo siguen al reordenar/recortar; si se borra el plano, se van con él
  if (SH && SH.followClips(state, lastSpans)) { renderTextLayer(); if (typeof renderTextList === 'function') renderTextList(); }
  lastSpans = SH ? SH.clipSpans(state.video) : {};
  const copy = JSON.parse(JSON.stringify({ media: state.media, video: hoverClip ? state.video.map((v) => (v === hoverClip ? { ...v, fx: hoverFx } : v)) : state.video, audioLanes: state.audioLanes, settings: state.settings, name: state.name, captions: state.captions || null, script: state.script || null, narrationPlan: state.narrationPlan || null, texts: state.texts || [], fx: state.fx || [], carousel: state.carousel || null, publicacion: state.publicacion || null, beats: state.beats || null }));
  history.splice(hIdx + 1); history.push(copy); if (history.length > 100) history.shift(); hIdx = history.length - 1;
  if (!noSave) { setSaved('Sin guardar…'); autosave(); }
}
function restore(snap) {
  Object.assign(state, JSON.parse(JSON.stringify(snap)));
  lastSpans = SH ? SH.clipSpans(state.video) : {};
  refreshSidePanels();
  renderAll(); renderSubList(); renderTextList(); renderTextLayer(); renderFxPanel(); setSaved('Sin guardar…'); autosave();
}
function undo() { if (hIdx > 0) { restore(history[--hIdx]); toast('↶ Deshecho: has vuelto al paso anterior.', { ms: 4000, action: { label: 'Rehacer (Ctrl+Y)', fn: redo } }); } else toast('No hay nada más que deshacer.', { ms: 1600 }); }
function redo() { if (hIdx < history.length - 1) { restore(history[++hIdx]); toast('↷ Rehecho', { ms: 1600 }); } else toast('No hay nada que rehacer.', { ms: 1600 }); }

// ---------- Avisos ----------
let toastT;
function toast(msg, { err = false, link = null, action = null, claude = false, ms = null } = {}) {
  const el = $('#toast'); el.className = 'toast' + (err ? ' err' : '') + (claude ? ' claude' : ''); el.innerHTML = '';
  el.append(document.createTextNode(msg));
  if (link) { const a = document.createElement('a'); a.textContent = 'Abrir carpeta'; a.onclick = () => caplis.showInFolder(link); el.append(a); }
  for (const ac of Array.isArray(action) ? action : action ? [action] : []) { const a = document.createElement('a'); a.textContent = ac.label; a.onclick = () => { el.classList.add('hidden'); ac.fn(); }; el.append(a); } // una o varias acciones
  clearTimeout(toastT); toastT = setTimeout(() => el.classList.add('hidden'), ms || (err || action ? 9000 : 5000)); // con botón, más tiempo para pulsarlo
  el.classList.remove('hidden');
}
function setSaved(txt) { const el = $('#tbSaved'); if (el) el.textContent = inEditor ? txt : ''; }

// ---------- Importar medios ----------
async function importFiles(paths) {
  if (!paths || !paths.length) return;
  let n = 0;
  for (const p of paths) {
    try { const info = await importMedia(p); state.media[info.path] = info; n++; }
    catch (e) { toast('No se pudo importar ' + p.split(/[\\/]/).pop() + ': ' + cleanErr(e), { err: true }); }
  }
  renderMedia(); snapshot();
  if (n) toast(n === 1 ? 'Archivo importado. Pulsa + o arrástralo a la línea de tiempo.' : n + ' archivos importados.');
}

function mediaClass(m) { return m.kind === 'audio' ? (m.isVoice ? 'voice' : m.isMusic ? 'music' : 'audio') : ''; }
function renderMedia() {
  const grid = $('#mediaGrid'); grid.innerHTML = '';
  const items = Object.values(state.media);
  $('#dropHint').classList.toggle('hidden', items.length > 0);
  for (const m of items) {
    const el = document.createElement('div'); el.className = 'media-item'; el.draggable = true; el.dataset.id = m.path;
    const ic = m.kind === 'audio' ? icon(m.isVoice ? 'mic' : 'sound') : icon('media');
    el.innerHTML = `<div class="thumb ${mediaClass(m)}" ${m.thumb ? `style="background-image:url('${m.thumb}')"` : ''}>${m.thumb ? '' : ic}</div>
      <div class="dur">${m.kind === 'image' ? 'foto' : fmtLen(m.duration)}</div><button class="add" title="Añadir a la línea de tiempo">+</button>${m.kind === 'image' || m.kind === 'video' ? `<button class="ontop" title="${m.kind === 'video' ? 'Poner encima, en pequeño (tu cámara, una reacción)' : 'Poner encima del vídeo (logo, pegatina)'}">⧉</button>` : ''}
      <div class="meta" title="${esc(m.name)}">${esc(m.name)}</div>`;
    el.addEventListener('dragstart', (e) => { e.dataTransfer.setData('text/media', m.path); });
    $('.add', el).onclick = () => appendMedia(m.path);
    if ($('.ontop', el)) $('.ontop', el).onclick = (e) => { e.stopPropagation(); addImageOverlay(m.path); };
    el.ondblclick = () => appendMedia(m.path);
    grid.append(el);
  }
}

// Añadir medio: vídeo/imagen a la pista principal; audio a la primera pista de audio libre en el cursor.
function appendMedia(id, atTime = null) {
  const m = state.media[id]; if (!m) return;
  if (m.kind === 'audio') {
    const start = atTime == null ? (state.audioLanes.flat().length ? snapTime(playT) : 0) : atTime;
    const lane = freeLaneAt(start, m.duration);
    state.audioLanes[lane].push({ id: uid(), mediaId: id, in: 0, out: m.duration, start, volume: 1, fadeIn: 0, fadeOut: 0, role: m.isVoice ? 'voice' : m.isMusic ? 'music' : undefined });
  } else {
    state.video.push({ id: uid(), mediaId: id, in: 0, out: m.duration, speed: 1, volume: 1, muted: false });
    autoFitIfNeeded(m);
  }
  renderAll(); snapshot();
}
function freeLaneAt(start, dur) {
  for (let i = 0; i < state.audioLanes.length; i++) {
    const busy = state.audioLanes[i].some((c) => start < c.start + (c.out - c.in) && start + dur > c.start);
    if (!busy) return i;
  }
  state.audioLanes.push([]); return state.audioLanes.length - 1;
}
// Reencuadre automático cuando el vídeo no tiene la forma del proyecto:
// - horizontal en proyecto vertical → «Llenar» (recorta los lados, como en TikTok) y se ofrece centrar en la acción;
// - vertical en proyecto horizontal → «Desenfoque» (recortarlo perdería casi toda la imagen).
function autoFitIfNeeded(m) {
  if (!m.width || !m.height) return;
  const projV = state.settings.height > state.settings.width, mediaV = m.height > m.width;
  if (state.settings.fit === 'cover' || state.settings.fit === 'blur') return;
  if (projV === mediaV) {
    if (!cropMatters(m)) return;
    state.settings.fit = 'blur'; applyFit(); // misma orientación, otra proporción (fotos 4:3): sin barras negras
    toast('Encuadre puesto en «Desenfoque»: lo que no tiene la forma del vídeo se ve entero, con su propia imagen desenfocada detrás (sin barras negras).', { action: { label: 'Mejor llenar recortando', fn: () => { state.settings.fit = 'cover'; applyFit(); renderInspector(); setPlayhead(); snapshot(); } } });
    return;
  }
  if (mediaV) {
    state.settings.fit = 'blur'; applyFit();
    toast('Encuadre puesto en «Desenfoque»: tu vídeo vertical se ve entero y los lados se rellenan con él mismo desenfocado.', { action: { label: 'Mejor llenar recortando', fn: () => { state.settings.fit = 'cover'; applyFit(); renderInspector(); setPlayhead(); snapshot(); } } });
  } else {
    state.settings.fit = 'cover'; applyFit();
    const vids = () => state.video.filter((c) => { const mm = state.media[c.mediaId]; return mm && mm.kind === 'video' && cropMatters(mm); });
    toast('El vídeo se recorta por los lados para llenar el formato ' + aspectName() + '. Si se corta algo importante, céntralo en la acción o míralo entero con fondo difuminado.', { action: [{ label: '🎯 Centrar en la acción', fn: () => autoCropClips(vids()) }, { label: 'Verlo entero (desenfoque)', fn: () => { state.settings.fit = 'blur'; applyFit(); renderInspector(); setPlayhead(); snapshot(); } }], ms: 14000 });
  }
}
function aspectName() { const { width: w, height: h } = state.settings; return w === h ? '1:1' : h > w ? (Math.abs(w / h - 0.8) < 0.01 ? '4:5' : '9:16') : '16:9'; }
function applyFit() { $('#stage').classList.toggle('fill', state.settings.fit === 'cover'); fitStage(); }
// Ajusta el visor al hueco disponible manteniendo el formato del proyecto.
function fitStage() {
  const wrap = $('#stageWrap'), st = $('#stage'); if (!wrap || !st) return;
  const pad = document.body.classList.contains('fullscreen') ? 0 : 16;
  const W = wrap.clientWidth - pad * 2, H = wrap.clientHeight - pad * 2; if (W <= 0 || H <= 0) return;
  const ratio = state.settings.width / state.settings.height;
  let w = W, h = W / ratio; if (h > H) { h = H; w = H * ratio; }
  st.style.width = Math.floor(w) + 'px'; st.style.height = Math.floor(h) + 'px';
  renderCaptionOverlay(); renderTextLayer();
}

// ---------- Línea de tiempo ----------
const hasOverlayTracks = () => ({ text: (state.texts || []).length > 0, fx: (state.fx || []).length > 0, subs: !!(state.captions && (state.captions.items || []).length) });
// Textos/efectos que coinciden en el tiempo van en filas distintas de su pista (si no, uno tapa al otro)
const OV_ROW = 22;
function ovDur(item, kind) { return kind === 'text' ? item.end - item.start : (item.dur ?? (CAT && CAT._raw.IMPACTS[item.type] ? CAT._raw.IMPACTS[item.type].dur : 0.3)); }
function ovRows(list, kind) {
  const rows = [], rowOf = new Map();
  for (const it of [...(list || [])].sort((a, b) => a.start - b.start)) {
    const end = it.start + Math.max(ovDur(it, kind), 10 / PPS);
    let r = rows.findIndex((e) => e <= it.start + 1e-6); if (r < 0) { r = rows.length; rows.push(0); }
    rows[r] = end; rowOf.set(it.id, r);
  }
  return { rowOf, n: Math.max(1, rows.length) };
}
const ovHeight = (n) => n * OV_ROW + 4;
function renderHeads() {
  const h = $('#tlHeads'); h.innerHTML = '';
  const ov = hasOverlayTracks();
  if (ov.text) { const d = document.createElement('div'); d.className = 'tl-head thin'; d.style.height = ovHeight(ovRows(state.texts, 'text').n) + 'px'; d.innerHTML = `${icon('text')}<span>${(state.texts || []).some((t) => t.img) ? 'Texto e imagen' : 'Texto'}</span>`; h.append(d); }
  if (ov.fx) { const d = document.createElement('div'); d.className = 'tl-head thin'; d.style.height = ovHeight(ovRows(state.fx, 'fx').n) + 'px'; d.innerHTML = `${icon('fx')}<span>Efectos</span>`; h.append(d); }
  if (ov.subs) { const d = document.createElement('div'); d.className = 'tl-head thin'; d.style.height = ovHeight(1) + 'px'; d.innerHTML = `${icon('cc')}<span>Subtítulos</span>`; h.append(d); }
  const main = document.createElement('div'); main.className = 'tl-head main'; main.innerHTML = `${icon('media')}<span>Vídeo</span>`; h.append(main);
  state.audioLanes.forEach((lane, i) => {
    const d = document.createElement('div'); d.className = 'tl-head';
    const roles = lane.map(roleOf); const only = roles.length && roles.every((r) => r === roles[0]) ? roles[0] : null;
    d.innerHTML = `${icon(only === 'voice' ? 'mic' : 'sound')}<span>${only ? { voice: 'Voz', music: 'Música', sfx: 'Sonidos' }[only] : 'Audio ' + (i + 1)}</span>`;
    h.append(d);
  });
}

function renderRuler() {
  const ruler = $('#ruler'); ruler.innerHTML = '';
  const dur = totalDur() + 4;
  const inner = $('#tlInner'); inner.style.width = Math.max($('#tlScroll').clientWidth, dur * PPS + 40) + 'px';
  const steps = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300];
  const step = steps.find((s) => s * PPS >= 70) || 600;
  const minor = step >= 10 ? step / 5 : step / 2;
  for (let t = 0; t <= dur; t += minor) {
    const isMajor = Math.abs(t / step - Math.round(t / step)) < 1e-6;
    const tick = document.createElement('div'); tick.className = 'tick' + (isMajor ? ' major' : ''); tick.style.left = t * PPS + 'px'; ruler.append(tick);
    if (isMajor) { const l = document.createElement('div'); l.className = 'lbl'; l.style.left = t * PPS + 'px'; l.textContent = step < 1 ? fmtShort(Math.floor(t + 1e-6)) + '.' + String(Math.round((t % 1) * 10) % 10) : fmtShort(t); ruler.append(l); }
  }
}

function makeClipEl(clip, kind, lane) {
  const m = state.media[clip.mediaId] || {};
  const el = document.createElement('div');
  const role = kind === 'audio' ? roleOf(clip) : null;
  const cls = role === 'voice' ? ' voice' : role === 'music' ? ' music' : '';
  el.className = `clip ${kind}${cls}` + (state.sel && state.sel.id === clip.id ? ' sel' : '') + (clip.muted ? ' muted' : '');
  el.dataset.id = clip.id;
  const dur = kind === 'video' ? clipDur(clip) : (clip.out - clip.in);
  const left = kind === 'video' ? videoStart(clip.id) : clip.start;
  el.style.left = left * PPS + 'px'; el.style.width = Math.max(8, dur * PPS) + 'px';
  let inner = '';
  if (m.thumb && kind === 'video') inner += `<div class="strip" style="background-image:url('${m.thumb}')"></div>`;
  if (m.wave) { // la onda del archivo entero, colocada para que se vea solo el tramo que usa el clip
    const sp = clip.speed || 1, full = (m.duration || (clip.out - clip.in)) / sp * PPS;
    inner += `<div class="wave" style="background-image:url('${m.wave}');background-size:${full.toFixed(1)}px 100%;background-position:${(-(clip.in || 0) / sp * PPS).toFixed(1)}px 0"></div>`;
  }
  if (kind === 'video' && clip.transition && clip.transition.type) inner += `<div class="trans" style="width:${Math.max(6, clip.transition.dur * PPS)}px"></div>`;
  const badges = [];
  if (clip.speed && clip.speed !== 1) badges.push(String(clip.speed).replace('.', ',') + '×');
  if (clip.rotate) badges.push('↻ ' + clip.rotate + '°');
  if (clip.enhanced) badges.push('✦ mejorado');
  if (role === 'music' && clip.ducking) badges.push('baja con la voz');
  if (missingMedia.includes(clip.mediaId)) badges.push('⚠ falta el archivo');
  if (clip.fx && CAT) { if (clip.fx.look && clip.fx.look !== 'none') badges.push(CAT.looks[clip.fx.look] || clip.fx.look); const mt = clip.fx.motion && (clip.fx.motion.type || clip.fx.motion); if (mt && mt !== 'none') badges.push('↗ ' + (CAT.motions[mt] ? CAT.motions[mt].name : mt)); }
  if (clip.afx && CAT) { const pr = clip.afx.preset || clip.afx; if (pr && pr !== 'none' && typeof pr === 'string') badges.push('♪ ' + (CAT.audioFx[pr] || pr)); }
  inner += `<div class="label">${esc(kind === 'video' ? (m.name || 'clip') : niceSoundName(m.name || 'audio'))}</div>`;
  if (!el.title) el.title = `${kind === 'video' ? (m.name || 'clip') : niceSoundName(m.name || 'audio')} · dura ${fmtDur(clipDur(clip))}` + (m.duration && (clip.in > 0.05 || clip.out < m.duration - 0.05) ? ` (trozo de ${fmtT(clip.in)} a ${fmtT(clip.out)} del original)` : '') + (kind === 'video' ? ' · arrástralo para moverlo; clic derecho para más' : ''); // los trozos cortos solo muestran «v…»
  if (badges.length && dur * PPS > 120) inner += `<div class="badge">${badges.join(' · ')}</div>`;
  if (dur * PPS > 70) inner += `<div class="cdur">${fmtLen(dur)}</div>`; // 1,9 s y no «0:01» (truncado)
  if (kind === 'audio') {
    if (clip.fadeIn > 0) inner += `<div class="fade" style="width:${clip.fadeIn * PPS}px"></div>`;
    if (clip.fadeOut > 0) inner += `<div class="fade out" style="right:0;width:${clip.fadeOut * PPS}px"></div>`;
  }
  inner += '<div class="h l"></div><div class="h r"></div>';
  el.innerHTML = inner;
  attachClipEvents(el, clip, kind, lane);
  return el;
}

// Botón en cada unión entre clips: elegir cómo pasa de uno a otro sin buscar el menú del clip.
const JOIN_TYPES = [['', 'Corte (sin transición)'], ['fade', 'Fundido'], ['smoothleft', 'Empuje'], ['fadeblack', 'A negro']];
function trName(c) { const t = c.transition && c.transition.type; return !t || t === 'none' ? 'Corte' : (CAT && CAT.transitions && CAT.transitions[t]) || t; }
function makeJoinEl(prev, c) {
  const has = !!(c.transition && c.transition.type && c.transition.type !== 'none');
  const b = document.createElement('button'); b.className = 'join' + (has ? ' on' : '');
  b.style.left = videoStart(c.id) * PPS + 'px'; b.textContent = '⇄';
  const nm = (x) => (state.media[x.mediaId] || {}).name || 'clip';
  b.title = `Paso de «${nm(prev)}» a «${nm(c)}»: ${trName(c)}. Clic para cambiarlo.`;
  b.addEventListener('mousedown', (e) => e.stopPropagation());
  b.addEventListener('click', (e) => {
    e.stopPropagation();
    const cur = has ? (c.transition.type === 'crossfade' ? 'fade' : c.transition.type) : '';
    const known = JOIN_TYPES.some(([v]) => v === cur);
    const items = JOIN_TYPES.map(([v, l]) => ({ label: (v === cur ? '✓ ' : ' ') + l, action: () => { setTransition(c, v); if (v) toast(`${l} entre «${nm(prev)}» y «${nm(c)}». Ctrl+Z para quitarlo.`); } }));
    if (has && !known) items.unshift({ label: '✓ ' + trName(c), action: () => {} });
    items.push('-', { label: 'Más transiciones y duración…', title: 'Las 42 transiciones y cuánto dura', action: () => { select('video', c.id); setTimeout(() => { const s = $('#insTrans'); if (s) { s.scrollIntoView({ block: 'center' }); s.focus(); } }, 60); } });
    const r = b.getBoundingClientRect(); ctxMenu(r.left, r.bottom + 4, items);
  });
  return b;
}

// Pistas de texto y efectos (encima del vídeo): barras que se arrastran para moverlas en el tiempo.
function makeOverlayEl(item, kind) {
  const el = document.createElement('div');
  const sel = state.sel && state.sel.kind === kind && state.sel.id === item.id;
  const dur = ovDur(item, kind);
  el.className = `clip ov ${kind}` + (sel ? ' sel' : '');
  el.style.left = item.start * PPS + 'px'; el.style.width = Math.max(10, dur * PPS) + 'px';
  const label = kind === 'text' ? (item.img ? ((state.media[item.img] || {}).kind === 'video' ? '🎥 ' : '🖼 ') + ((state.media[item.img] || {}).name || 'imagen') : item.text) : (CAT && CAT.impacts[item.type] ? CAT.impacts[item.type].name : item.type);
  el.title = label + ' · ' + fmt(item.start);
  el.innerHTML = `<div class="label">${esc(label)}</div>` + (kind === 'text' ? '<div class="h l" title="Arrastra para cambiar cuándo empieza"></div><div class="h r" title="Arrastra para cambiar cuánto dura"></div>' : '');
  $$('.h', el).forEach((h) => h.addEventListener('mousedown', (e) => {
    e.preventDefault(); e.stopPropagation();
    state.sel = { kind, id: item.id }; selectText(item.id);
    const left = h.classList.contains('l'), x0 = e.clientX, s0 = item.start, e0 = item.end;
    const move = (ev) => {
      const d = (ev.clientX - x0) / PPS;
      // un vídeo encima recortado por delante empieza más adentro (in), y no se alarga más allá de lo que dura
      const vm = item.img && (state.media[item.img] || {}).kind === 'video' ? state.media[item.img] : null, in0 = item._in0 ?? (item._in0 = item.in || 0);
      if (left) { let ns = clamp(snapTime(s0 + d), 0, e0 - 0.2); if (vm) { ns = Math.max(ns, s0 - in0); item.in = in0 + (ns - s0); } item.start = ns; }
      else { let ne = Math.max(s0 + 0.2, snapTime(e0 + d)); if (vm && vm.duration) ne = Math.min(ne, item.start + vm.duration - (item.in || 0)); item.end = ne; }
      renderTracks(); renderTextLayer();
    };
    const up = () => { document.removeEventListener('mousemove', move); document.removeEventListener('mouseup', up); delete item._in0; snapshot(); selectText(item.id); renderHeads(); renderTracks(); };
    document.addEventListener('mousemove', move); document.addEventListener('mouseup', up);
  }));
  el.addEventListener('mousedown', (e) => {
    if (e.target.classList.contains('h')) return;
    e.preventDefault(); e.stopPropagation();
    state.sel = { kind, id: item.id }; if (kind === 'text') selectText(item.id); else { openTab('fx'); renderFxPanel(); }
    const startX = e.clientX, orig = item.start; let moved = false;
    const move = (ev) => {
      if (!moved && Math.abs(ev.clientX - startX) < 3) return; moved = true;
      const ns = snapTime(Math.max(0, orig + (ev.clientX - startX) / PPS));
      if (kind === 'text') { const d = item.end - item.start; item.start = ns; item.end = ns + d; } else item.start = ns;
      renderTracks(); renderTextLayer();
    };
    const up = () => { document.removeEventListener('mousemove', move); document.removeEventListener('mouseup', up); if (moved) { snapshot(); if (kind === 'text') selectText(item.id); else renderFxPanel(); } renderTracks(); };
    document.addEventListener('mousemove', move); document.addEventListener('mouseup', up);
  });
  el.addEventListener('dblclick', () => seek(item.start + 0.01));
  el.addEventListener('contextmenu', (e) => clipContextMenu(e, item, kind));
  return el;
}
function renderTracks() {
  const tr = $('#tracks'); tr.innerHTML = '';
  const ov = hasOverlayTracks();
  for (const [kind, list, on] of [['text', state.texts, ov.text], ['fx', state.fx, ov.fx]]) {
    if (!on) continue;
    const { rowOf, n } = ovRows(list, kind);
    const t = document.createElement('div'); t.className = 'track thin'; t.dataset.kind = kind; t.style.height = ovHeight(n) + 'px';
    (list || []).forEach((x) => { const el = makeOverlayEl(x, kind); el.style.top = (2 + (rowOf.get(x.id) || 0) * OV_ROW) + 'px'; el.style.height = (OV_ROW - 3) + 'px'; el.style.bottom = 'auto'; t.append(el); });
    tr.append(t);
  }
  if (ov.subs) { // una fila con cada frase: clic = ir allí y editarla
    const t = document.createElement('div'); t.className = 'track thin'; t.dataset.kind = 'subs'; t.style.height = ovHeight(1) + 'px';
    state.captions.items.forEach((c, i) => {
      const el = document.createElement('div'); el.className = 'clip ov subs';
      el.style.left = c.start * PPS + 'px'; el.style.width = Math.max(6, (c.end - c.start) * PPS - 2) + 'px'; el.style.top = '2px'; el.style.height = (OV_ROW - 3) + 'px'; el.style.bottom = 'auto';
      el.title = c.text; el.innerHTML = `<div class="label">${esc(c.text)}</div>`;
      el.addEventListener('mousedown', (e) => { e.preventDefault(); e.stopPropagation(); seek(c.start + 0.01); openTab('subs'); const ta = $(`#subList .sub-row[data-i="${i}"] textarea`); if (ta) { ta.scrollIntoView({ block: 'center' }); ta.focus(); } });
      t.append(el);
    });
    tr.append(t);
  }
  if ((state.beats || []).length) {
    const bm = document.createElement('div'); bm.className = 'beat-marks';
    bm.innerHTML = state.beats.map((b) => `<i style="left:${(b * PPS).toFixed(1)}px"></i>`).join('');
    tr.append(bm);
  }
  const vt = document.createElement('div'); vt.className = 'track main' + (state.video.length ? '' : ' empty'); vt.dataset.kind = 'video';
  vt.dataset.empty = 'Arrastra aquí tus vídeos o imágenes';
  state.video.forEach((c) => vt.append(makeClipEl(c, 'video')));
  if (!state.carousel) state.video.forEach((c, i) => { if (i) vt.append(makeJoinEl(state.video[i - 1], c)); }); // en un carrusel no hay transiciones
  tr.append(vt);
  state.audioLanes.forEach((lane, i) => {
    const at = document.createElement('div'); at.className = 'track' + (lane.length ? '' : ' empty'); at.dataset.kind = 'audio'; at.dataset.lane = i;
    at.dataset.empty = 'Arrastra aquí música, voz o efectos';
    if (!lane.length && i === 0 && !state.audioLanes.flat().length && state.video.length) { // atajo a la música para quien no sabe dónde está
      const b = document.createElement('button'); b.className = 'lane-add'; b.textContent = '♪ Añadir música';
      b.onclick = (e) => { e.stopPropagation(); libFiltro = 'musica'; openTab('library'); renderLibrary(); }; at.append(b); at.classList.add('has-add'); at.dataset.empty = 'o arrastra aquí música, voz o efectos';
    }
    lane.forEach((c) => at.append(makeClipEl(c, 'audio', i)));
    tr.append(at);
  });
  setupDrop(vt, 'video');
  $$('.track[data-kind=audio]', tr).forEach((t) => setupDrop(t, 'audio', +t.dataset.lane));
  // Clic en zona vacía de una pista: mueve el cursor y quita la selección
  $$('.track', tr).forEach((t) => t.addEventListener('mousedown', (e) => {
    if (e.target !== t) return;
    seek((e.clientX - t.getBoundingClientRect().left) / PPS); select(null);
  }));
}

function setupDrop(trackEl, kind, lane) {
  trackEl.addEventListener('dragover', (e) => {
    if (!e.dataTransfer.types.includes('text/media') && !e.dataTransfer.types.includes('text/libpath')) return;
    e.preventDefault();
    let mk = $('#dropMarker'); if (!mk) { mk = document.createElement('div'); mk.id = 'dropMarker'; mk.className = 'drop-marker'; $('#tlInner').append(mk); }
    mk.style.left = Math.max(0, e.clientX - trackEl.getBoundingClientRect().left) + 'px';
  });
  trackEl.addEventListener('drop', (e) => {
    e.preventDefault(); $('#dropMarker')?.remove();
    const lib = e.dataTransfer.getData('text/libpath');
    if (lib) { addLibraryAudio(lib, Math.max(0, (e.clientX - trackEl.getBoundingClientRect().left) / PPS), e.dataTransfer.getData('text/libfolder'), kind === 'audio' ? lane : null); return; }
    const mediaId = e.dataTransfer.getData('text/media'); if (!mediaId) return;
    const m = state.media[mediaId]; if (!m) return;
    const t = Math.max(0, (e.clientX - trackEl.getBoundingClientRect().left) / PPS);
    if ((kind === 'audio') !== (m.kind === 'audio')) { toast(m.kind === 'audio' ? 'El audio va en una pista de audio.' : 'Los vídeos e imágenes van en la pista de vídeo.', { err: true }); return; }
    if (kind === 'audio') { state.audioLanes[lane].push({ id: uid(), mediaId, in: 0, out: m.duration, start: snapTime(t), volume: 1, fadeIn: 0, fadeOut: 0, role: m.isVoice ? 'voice' : m.isMusic ? 'music' : undefined }); renderAll(); snapshot(); }
    else appendMedia(mediaId);
  });
  trackEl.addEventListener('dragleave', () => $('#dropMarker')?.remove());
}

function snapTime(t) {
  if (!snap) return Math.max(0, t);
  const points = [0, playT, videoDur()];
  for (const it of videoLayout().items) points.push(it.start, it.start + it.d);
  state.audioLanes.flat().forEach((c) => { points.push(c.start, c.start + (c.out - c.in)); });
  for (const b of state.beats || []) points.push(b);
  let best = t, bd = 10 / PPS;
  for (const p of points) if (Math.abs(p - t) < bd) { bd = Math.abs(p - t); best = p; }
  return Math.max(0, best);
}

// Arrastre y recorte de clips.
function attachClipEvents(el, clip, kind, lane) {
  el.addEventListener('contextmenu', (e) => clipContextMenu(e, clip, kind, lane));
  el.addEventListener('mousedown', (e) => {
    if (e.target.classList.contains('h')) return;
    select(kind, clip.id, lane); e.preventDefault();
    if (kind === 'video') { startReorder(e, clip); return; }
    const startX = e.clientX, startY = e.clientY, orig = clip.start; let curLane = lane; let moved = false;
    const move = (ev) => {
      if (!moved && Math.abs(ev.clientX - startX) < 3 && Math.abs(ev.clientY - startY) < 3) return; moved = true;
      clip.start = snapTime(Math.max(0, orig + (ev.clientX - startX) / PPS));
      // Cambiar de pista arrastrando en vertical
      const over = document.elementsFromPoint(ev.clientX, ev.clientY).find((x) => x.classList && x.classList.contains('track') && x.dataset.kind === 'audio');
      if (over && +over.dataset.lane !== curLane) {
        const nl = +over.dataset.lane; state.audioLanes[curLane] = state.audioLanes[curLane].filter((c) => c !== clip); state.audioLanes[nl].push(clip); curLane = nl; state.sel.lane = nl;
      }
      renderTracks();
    };
    const up = () => { document.removeEventListener('mousemove', move); document.removeEventListener('mouseup', up); if (moved) { renderRuler(); snapshot(); } };
    document.addEventListener('mousemove', move); document.addEventListener('mouseup', up);
  });
  $$('.h', el).forEach((h) => h.addEventListener('mousedown', (e) => {
    e.stopPropagation(); e.preventDefault(); select(kind, clip.id, lane);
    const left = h.classList.contains('l'); const startX = e.clientX; const inO = clip.in, outO = clip.out, stO = clip.start || 0;
    const m = state.media[clip.mediaId];
    const max = m && m.kind !== 'image' ? m.duration : 3600;
    const move = (ev) => {
      const d = (ev.clientX - startX) / PPS * (clip.speed || 1);
      if (left) { clip.in = clamp(inO + d, 0, clip.out - 0.1); if (kind === 'audio') clip.start = Math.max(0, stO + (clip.in - inO) / (clip.speed || 1)); }
      else clip.out = clamp(outO + d, clip.in + 0.1, max);
      renderTracks(); renderInspector();
    };
    const up = () => {
      document.removeEventListener('mousemove', move); document.removeEventListener('mouseup', up);
      if (kind === 'video') { rippleAfterTrim(clip, inO, outO); renderAll(); } // los clips son objetos nuevos: redibujar
      renderRuler(); snapshot();
    };
    document.addEventListener('mousemove', move); document.addEventListener('mouseup', up);
  }));
}
// Mueve d segundos (d < 0: hacia atrás) todo lo que empieza en t o después, salvo vídeo y música.
function shiftOverlays(t, d) {
  for (const lane of state.audioLanes) for (const c of lane) if (roleOf(c) !== 'music' && c.start >= t - 1e-3) c.start += d;
  if (state.captions && state.captions.items) for (const c of state.captions.items) if (c.start >= t - 1e-3) { c.start += d; c.end += d; if (c.words) c.words = c.words.map((w) => ({ ...w, s: w.s + d, e: w.e + d })); }
  for (const x of state.texts || []) if (!x.clip && x.start >= t - 1e-3) { x.start += d; x.end += d; }
  for (const f of state.fx || []) if (f.start >= t - 1e-3) f.start += d;
}
// Tras recortar un clip de vídeo por su borde, lo que va detrás (voces, subtítulos, textos, efectos) se mueve con él.
function rippleAfterTrim(clip, inO, outO) {
  const sp = clip.speed || 1, inN = clip.in, outN = clip.out;
  if (Math.abs(inN - inO) < 1e-3 && Math.abs(outN - outO) < 1e-3) return;
  const idx = state.video.indexOf(clip), next = state.video[idx + 1];
  if ((clip.transition && clip.transition.type && idx > 0) || (next && next.transition && next.transition.type)) return;
  clip.in = inO; clip.out = outO; const S = videoStart(clip.id);
  const C = () => state.video.find((c) => c.id === clip.id); // rippleCut cambia los objetos: siempre por id
  if (inN > inO) rippleCut(S, S + (inN - inO) / sp); // recortado por delante
  else if (inN < inO) { C().in = inN; shiftOverlays(S, (inO - inN) / sp); }
  const S2 = videoStart(clip.id), endO = S2 + (outO - inN) / sp, endN = S2 + (outN - inN) / sp;
  if (outN < outO) rippleCut(endN, endO);
  else if (outN > outO) shiftOverlays(endO, endN - endO);
  const cur = C(); if (cur) { cur.in = inN; cur.out = outN; }
}

// Reordenar clips de vídeo arrastrando.
// Tras reordenar: cada subtítulo, voz, texto o efecto viaja con el plano sobre el que empezaba.
function followReorder(before) {
  const after = SH ? SH.clipSpans(state.video) : {}; const ids = Object.keys(before);
  const map = (t) => { const id = ids.find((k) => t >= before[k][0] - 1e-3 && t < before[k][1] - 1e-3); return id && after[id] ? t - before[id][0] + after[id][0] : t; };
  for (const lane of state.audioLanes) for (const c of lane) if (roleOf(c) !== 'music') c.start = map(c.start);
  if (state.captions && state.captions.items) {
    state.captions.items = state.captions.items.map((c) => { const d = map(c.start) - c.start; return d ? { ...c, start: c.start + d, end: c.end + d, words: c.words && c.words.map((w) => ({ ...w, s: w.s + d, e: w.e + d })) } : c; }).sort((a, b) => a.start - b.start);
  }
  let movedTexts = 0;
  for (const x of state.texts || []) if (!x.clip && x.start >= 0.05) { const d = map(x.start) - x.start; if (Math.abs(d) > 0.01) movedTexts++; x.start += d; x.end += d; } // un título al empezar (0:00) se queda al empezar
  for (const f of state.fx || []) f.start = map(f.start);
  return movedTexts;
}
// Mover un clip un puesto (menú del clic derecho): lo mismo que arrastrarlo, para quien no sabe que se arrastra.
function moveClipBy(clip, dir) {
  const idx = state.video.indexOf(clip), to = idx + dir; if (idx < 0 || to < 0 || to >= state.video.length) return;
  const spans0 = SH ? SH.clipSpans(state.video) : {}; const joins0 = state.video.map((c) => c.transition || null);
  state.video.splice(idx, 1); state.video.splice(to, 0, clip);
  state.video.forEach((c, i) => { c.transition = i ? joins0[i] && { ...joins0[i] } : null; });
  const mt = followReorder(spans0); renderAll(); setPlayhead(); snapshot();
  toast(`Clip movido ${dir < 0 ? 'antes' : 'después'} (ahora es el ${to + 1}.º de ${state.video.length}).${mt ? ` ${mt === 1 ? 'Un texto se ha movido' : mt + ' textos se han movido'} con él.` : ''} También puedes arrastrarlo. Ctrl+Z para deshacer.`);
}
function startReorder(e, clip) {
  const startX = e.clientX; let moved = false; const spans0 = SH ? SH.clipSpans(state.video) : {};
  const joins0 = state.video.map((c) => c.transition || null), order0 = state.video.map((c) => c.id).join(); // la transición es de la unión, no del clip: «fundido entre todos» sigue igual tras reordenar
  const move = (ev) => {
    if (Math.abs(ev.clientX - startX) < 6 && !moved) return; moved = true;
    const idx = state.video.findIndex((c) => c.id === clip.id);
    const centers = state.video.map((c) => videoStart(c.id) + clipDur(c) / 2);
    const mouseT = (ev.clientX - $('#tracks').getBoundingClientRect().left) / PPS;
    let target = centers.findIndex((c) => mouseT < c); if (target === -1) target = state.video.length - 1;
    if (target !== idx && target >= 0) { const [x] = state.video.splice(idx, 1); state.video.splice(target, 0, x); renderTracks(); }
  };
  const up = () => { document.removeEventListener('mousemove', move); document.removeEventListener('mouseup', up); if (moved && state.video.map((c) => c.id).join() !== order0) { state.video.forEach((c, i) => { c.transition = i ? joins0[i] && { ...joins0[i] } : null; }); const mt = followReorder(spans0); renderAll(); snapshot(); if (mt) toast(`${mt === 1 ? 'Un texto se ha movido' : mt + ' textos se han movido'} con su clip. Ctrl+Z para deshacer.`); } };
  document.addEventListener('mousemove', move); document.addEventListener('mouseup', up);
}

function select(kind, id, lane) { state.sel = id ? { kind, id, lane } : null; renderTracks(); renderInspector(); updateEnhanceTarget(); if (!$('[data-panel=fx]').classList.contains('hidden')) renderFxPanel(); }
function selectedClip() {
  if (!state.sel) return null;
  if (state.sel.kind === 'video') return state.video.find((c) => c.id === state.sel.id);
  return state.audioLanes[state.sel.lane]?.find((c) => c.id === state.sel.id);
}

// ---------- Inspector ----------
const panLabel = (v) => Math.abs(v) < 0.03 ? 'Centro' : (v < 0 ? 'I ' : 'D ') + Math.round(Math.abs(v) * 100) + '%';
function fxSummary(fx) {
  if (!fx || !CAT) return '<span class="muted small">Natural, sin movimiento</span>';
  const p = [];
  if (fx.look && fx.look !== 'none') p.push(CAT.looks[fx.look] || fx.look);
  for (const [k, d] of Object.entries(CAT.adjust)) if (fx[k] != null && fx[k] !== d.def) p.push(d.name);
  const mt = fx.motion && (fx.motion.type || fx.motion); if (mt && mt !== 'none') p.push(CAT.motions[mt] ? CAT.motions[mt].name : mt);
  if (fx.fadeIn) p.push('aparece de negro'); if (fx.fadeOut) p.push('se funde a negro');
  return p.length ? p.map((x) => `<span class="chip">${esc(x)}</span>`).join('') : '<span class="muted small">Natural, sin movimiento</span>';
}
document.addEventListener('click', (e) => { if (e.target && e.target.id === 'txCarGo') openTab('carousel'); });
document.addEventListener('click', (e) => {
  const id = e.target && e.target.id;
  if (id === 'subToStyle') $('#subStyleTitle').scrollIntoView({ block: 'start', behavior: 'smooth' });
  if (id === 'mediaToOverlay') { openTab('text'); setTimeout(() => { const b = $('#btnAddImg'); b.scrollIntoView({ block: 'center', behavior: 'smooth' }); b.classList.add('flash'); setTimeout(() => b.classList.remove('flash'), 1500); addImageOverlay(); }, 50); } // abre ya el selector de archivo
  const tb = e.target && e.target.closest && e.target.closest('.tabs button'); if (tb && tb.dataset.tab !== 'text') wantEndScreen = false; // cambió de idea
  if (id === 'mediaToText') { if (!state.video.length) { toast('Primero añade un vídeo.'); return; } seek(videoDur()); openTab('text'); wantEndScreen = true; toast('Elige una plantilla de texto: irá después del vídeo, sobre la última imagen quieta.'); }
});
// Clic en el número de un deslizador (100 %, 1,00×…) para escribir el valor exacto
document.addEventListener('click', (e) => {
  const v = e.target && e.target.closest && e.target.closest('.row .val'); if (!v || v.querySelector('input')) return;
  const r = v.previousElementSibling; if (!r || r.type !== 'range') return;
  if (/^\s*([ID]\s|Centro)/.test(v.textContent)) return; // panorama (I/D): mejor con el deslizador
  // escala de lo que se ve: «20%», «+20» (Brillo) o «1.50×»; se deduce comparando el número con el deslizador
  const shown = parseFloat(v.textContent.replace(',', '.').replace(/[^\d.+-]/g, '')), rv = +r.value;
  let k = /%/.test(v.textContent) ? 100 : 1;
  if (rv && isFinite(shown) && shown) k = Math.abs(shown / rv) > 10 ? 100 : 1; else if (+r.max <= 1 && +r.min >= -1) k = 100;
  const old = v.textContent;
  const inp = document.createElement('input'); inp.type = 'text'; inp.inputMode = 'decimal'; inp.className = 'val-edit'; // texto: así vale escribir «1,5» o «1.5»
  inp.value = String(Math.round(+r.value * k * 100) / 100).replace('.', ','); v.textContent = ''; v.append(inp); inp.focus(); inp.select();
  const done = (ok) => { const x = parseFloat(String(inp.value).replace(',', '.')); v.textContent = old; if (ok && isFinite(x)) { r.value = Math.min(+r.max, Math.max(+r.min, x / k)); r.dispatchEvent(new Event('input', { bubbles: true })); r.dispatchEvent(new Event('change', { bubbles: true })); } };
  inp.onkeydown = (ev) => { ev.stopPropagation(); if (ev.key === 'Enter') { inp.onblur = null; done(true); } if (ev.key === 'Escape') { inp.onblur = null; done(false); } };
  inp.onblur = () => done(true);
});
// Narrar: cuánto durará la voz (≈2,6 palabras por segundo) comparado con lo que queda de vídeo desde el cursor
document.addEventListener('input', (e) => {
  if (!e.target || (e.target.id !== 'ttsText' && e.target.id !== 'ttsSpeed')) return;
  const w = $('#ttsText').value.trim().split(/\s+/).filter(Boolean).length, est = w / 2.6 / (+($('#ttsSpeed') || {}).value || 1), left = Math.max(0, videoDur() - playT);
  $('#ttsEst').textContent = !w ? '' : `Durará unos ${Math.max(1, Math.round(est))} s${state.video.length ? (est > left + 0.5 ? ` · desde el cursor quedan ${Math.round(left)} s de vídeo: sobrará voz` : ` · cabe en el vídeo (quedan ${Math.round(left)} s)`) : ''}.`;
});
function openTab(name) { const b = $(`.tabs button[data-tab="${name}"]`); if (b && !b.classList.contains('active')) b.click(); }
const ASPECTS = [['1920x1080', '16:9', 'YouTube'], ['1080x1920', '9:16', 'Reels · TikTok'], ['1080x1080', '1:1', 'Cuadrado'], ['1080x1350', '4:5', 'Instagram']];
function renderInspector() {
  const box = $('#inspector'); const c = selectedClip();
  const back = $('#inspBack'); if (back) { back.classList.toggle('hidden', !c); back.onclick = () => { state.sel = null; renderAll(); }; }
  if (!c) { renderProjectInspector(box); return; }
  const m = state.media[c.mediaId] || {};
  const isV = state.sel.kind === 'video';
  $('#inspTitle').textContent = isV ? (m.kind === 'image' ? 'Foto' : 'Clip de vídeo') : 'Clip de audio';
  const dur = isV ? clipDur(c) : (c.out - c.in);
  const role = isV ? null : roleOf(c);
  const idx = state.video.indexOf(c);
  box.innerHTML = `
    <div class="group">
      <div class="title">${esc(m.name || 'clip')}</div>
      <span class="chip">${fmtLen(dur)}</span>${c.enhanced ? '<span class="chip ok">voz mejorada</span>' : ''}
    </div>
    <div class="group">
      <div class="lbl">Herramientas rápidas</div>
      <div class="quick-acts">
        ${isV && m.hasAudio ? '<button data-act="sil" title="Detecta las pausas y las corta solo">Quitar silencios</button>' : ''}
        ${!isV ? '<button data-act="sil" title="Detecta las pausas y las corta solo">Quitar silencios</button>' : ''}
        ${isV && m.hasAudio && !c.muted ? '<button data-act="detach" title="Pasa el sonido a una pista de audio para moverlo o recortarlo aparte">Separar audio</button>' : ''}
        ${isV && m.kind === 'video' ? '<button data-act="freeze" title="Deja la imagen quieta 2 segundos en el cursor">Congelar imagen</button>' : ''}
        ${isV && m.kind === 'video' && (c.out - c.in) / (c.speed || 1) > 45 ? '<button data-act="hl" class="accent" title="Se queda con los momentos de más energía (risas, gritos, acción) y quita el resto. Ctrl+Z lo deshace">✨ Resumen de 30 s</button>' : ''}
        ${isV && m.kind === 'video' && c.out - c.in > 10 ? `<button data-act="scenes" title="Busca dónde cambia la imagen (otro plano, otra toma) y corta ahí el clip. Para cortar donde tú quieras usa Dividir (tecla S)">✂ Cortar en cada cambio de escena</button>` : ''}
        ${isV ? '<button data-act="light" title="Mide la luz y el color y lo corrige si está oscuro, quemado o apagado (brillo a mano: Color, luz y movimiento)">☀ Arreglar luz</button>' : ''}
        ${isV ? `<button data-act="rot" title="Gira el clip 90° (para vídeos grabados de lado)">Girar ↻${c.rotate ? ' (' + c.rotate + '°)' : ''}</button>` : ''}
        ${isV && m.kind === 'video' && state.video.length > 1 ? '<button data-act="pip" title="Lo saca de la pista y lo pone en un recuadro sobre el resto (tu cámara, una reacción)">Poner encima</button>' : ''}
        <button data-act="dup" title="Ctrl+D">Duplicar</button>
        ${!isV && role === 'voice' ? '<button data-act="enh" title="Quita ruido y eco de la voz">Mejorar voz</button>' : ''}
        ${!isV && role === 'music' && Math.max(...state.audioLanes.flat().filter((x) => x.mediaId === c.mediaId).map((x) => x.start + (x.out - x.in) / (x.speed || 1))) < videoDur() - 0.5 ? '<button data-act="loop" title="Repite la música seguida hasta que acabe el vídeo">Repetir hasta el final</button>' : ''}
        ${!isV && role === 'music' ? '<button data-act="beat" class="accent" title="Detecta los golpes de la música y cuadra los cortes del vídeo con ellos">♪ Cortes al ritmo</button>' : ''}
      </div>
    </div>
    ${!isV ? `<div class="group">
      <div class="lbl">Tipo de audio</div>
      <div class="seg" id="insRole"><button data-v="voice">Voz</button><button data-v="music">Música</button><button data-v="sfx">Efecto</button></div>
      ${role === 'music' ? `<label class="check" title="La música baja de volumen automáticamente cuando hay voz"><input type="checkbox" id="insDuck" ${c.ducking ? 'checked' : ''}> Bajar la música cuando se habla</label>` : ''}
    </div>` : ''}
    <div class="group"${m.kind === 'image' ? ' hidden' : ''}>
      <div class="row"><span>Volumen</span><input type="range" id="insVol" min="0" max="2" step="0.05" value="${c.volume ?? 1}"><span class="val" id="insVolV">${Math.round((c.volume ?? 1) * 100)}%</span></div>
      ${m.hasAudio || !isV ? `<label class="check"><input type="checkbox" id="insMute" ${c.muted ? 'checked' : ''}> Silenciar</label>` : ''}
    </div>
    ${isV ? `<div class="group">
      ${m.kind === 'image' ? `<div class="row" title="Cuántos segundos se ve esta foto"><span>Duración</span><input type="number" id="insImgDur" min="0.5" max="60" step="0.5" value="${+clipDur(c).toFixed(1)}" style="width:72px"><span class="muted small">segundos</span></div>${state.video.filter((x) => (state.media[x.mediaId] || {}).kind === 'image').length > 1 ? '<div class="row"><span></span><button class="ghost small" id="insImgAll" title="Pone esta misma duración a todas las fotos del vídeo">Esta duración en todas las fotos</button></div>' : ''}` : `<div class="row"><span>Velocidad</span><input type="range" id="insSpeed" min="0.25" max="4" step="0.05" value="${c.speed || 1}"><span class="val" id="insSpeedV">${(c.speed || 1).toFixed(2).replace('.', ',')}×</span></div>`}
      <div class="row" title="Acercar la imagen (por ejemplo a una cara o un detalle)"><span>Zoom</span><input type="range" id="insZoom" min="1" max="3" step="0.05" value="${c.zoom || 1}"><span class="val" id="insZoomV">${Math.round((c.zoom || 1) * 100)}%</span></div>
      ${(c.zoom || 1) > 1 ? `<div class="row" title="Hacia dónde se acerca"><span>↔ Centro</span><input type="range" id="insZoomX" min="0" max="1" step="0.01" value="${c.zoomX ?? 0.5}"><span class="val" id="insZoomXV">${Math.round((c.zoomX ?? 0.5) * 100)}%</span></div>
      <div class="row" title="Hacia dónde se acerca"><span>↕ Centro</span><input type="range" id="insZoomY" min="0" max="1" step="0.01" value="${c.zoomY ?? 0.5}"><span class="val" id="insZoomYV">${Math.round((c.zoomY ?? 0.5) * 100)}%</span></div>` : ''}
      ${(state.settings.fit || 'contain') === 'contain' && (m.kind === 'video' || m.kind === 'image') && cropMatters(m) ? `<div class="target fit-note">Este clip no tiene la forma del vídeo: se verán barras negras. <a data-fitfix="blur">Rellenar con desenfoque</a> · <a data-fitfix="cover">Llenar recortando</a></div>` : ''}
      ${state.settings.fit === 'cover' ? `<div class="row" title="Qué parte del vídeo se ve al recortar"><span>Encuadre</span><input type="range" id="insCropX" min="0" max="1" step="0.01" value="${c.cropX ?? 0.5}"><span class="val" id="insCropXV">${Math.round((c.cropX ?? 0.5) * 100)}%</span></div>${m.kind === 'video' && cropMatters(m) ? '<button id="insAutoCrop" class="ghost small wide" title="Mira dónde hay más movimiento en este clip y coloca ahí el encuadre">🎯 Centrar en la acción</button>' : ''}` : ''}
    </div>
    ${idx > 0 && !state.carousel ? `<div class="group">
      <div class="lbl">Transición de entrada</div>
      <select id="insTrans" style="width:100%">${Object.entries((CAT && CAT.transitions) || { none: 'Corte' }).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('')}</select>
      <div class="row" style="margin-top:8px"><span>Duración</span><input type="range" id="insTransDur" min="0.2" max="2" step="0.1" value="${(c.transition && c.transition.dur) || 0.6}"><span class="val" id="insTransDurV">${((c.transition && c.transition.dur) || 0.6).toFixed(1).replace('.', ',')} s</span></div>
    </div>` : ''}
    <div class="group">
      <div class="lbl">Efectos del clip</div>
      <div class="fx-summary">${fxSummary(c.fx)}</div>
      <button id="insFx" class="ghost small wide">${icon('fx')} Color, luz y movimiento</button>
    </div>` : `<div class="group">
      <div class="lbl">Efecto de sonido</div>
      <select id="insAfx" style="width:100%">${Object.entries((CAT && CAT.audioFx) || { none: 'Sin efecto' }).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('')}</select>
      <div class="row" style="margin-top:8px" title="Izquierda / derecha"><span>Panorama</span><input type="range" id="insPan" min="-1" max="1" step="0.05" value="${(c.afx && c.afx.pan) || 0}"><span class="val" id="insPanV">${panLabel((c.afx && c.afx.pan) || 0)}</span></div>
    </div>
    <div class="group">
      <div class="row" title="El sonido sube poco a poco al empezar (segundos)"><span>Fundido al empezar</span><input type="range" id="insFin" min="0" max="5" step="0.1" value="${c.fadeIn || 0}"><span class="val" id="insFinV">${(c.fadeIn || 0).toFixed(1).replace('.', ',')} s</span></div>
      <div class="row" title="El sonido se apaga poco a poco al acabar (segundos). Para la música, 2–4 s queda natural"><span>Fundido al final</span><input type="range" id="insFout" min="0" max="5" step="0.1" value="${c.fadeOut || 0}"><span class="val" id="insFoutV">${(c.fadeOut || 0).toFixed(1).replace('.', ',')} s</span></div>
    </div>`}
    <div class="group hint">${icon('cut')} <span class="kbd">S</span> dividir · <span class="kbd">Supr</span> eliminar · clic derecho en el clip: más opciones</div>`;
  $$('.quick-acts [data-act]', box).forEach((b) => b.onclick = () => ({
    sil: () => removeSilences(isV ? 'video' : 'audio', c, state.sel && state.sel.lane), pip: () => clipToOverlay(c), hl: () => highlightClip(c, 30),
    detach: () => detachAudio(c), light: () => autoLightClips(sameSource(c)), freeze: () => freezeFrame(), dup: () => duplicateSelected(), enh: () => openTab('enhance'), beat: () => cutsToBeat(c), scenes: () => splitScenes(c), rot: () => { c.rotate = ((c.rotate || 0) + 90) % 360 || undefined; renderAll(); setPlayhead(); snapshot(); }, loop: () => loopMusic(c, state.sel && state.sel.lane),
  })[b.dataset.act]());
  const bind = (id, vid, fn, suf, live) => { const r = $('#' + id); if (!r) return; r.oninput = () => { fn(parseFloat(r.value)); $('#' + vid).textContent = suf(parseFloat(r.value)); renderTracks(); if (live) setPlayhead(); }; r.onchange = () => { renderRuler(); snapshot(); }; };
  bind('insVol', 'insVolV', (v) => c.volume = v, (v) => Math.round(v * 100) + '%', true);
  if ($('#insMute')) $('#insMute').onchange = (e) => { c.muted = e.target.checked; renderTracks(); setPlayhead(); snapshot(); };
  if (isV) {
    bind('insSpeed', 'insSpeedV', (v) => c.speed = v, (v) => v.toFixed(2).replace('.', ',') + '×');
  if (isV && $('#insImgDur')) {
    const setDur = (x, d) => speedRipple(x, () => { x.out = x.in + d * (x.speed || 1); });
    const val = () => Math.max(0.5, Math.min(60, parseFloat($('#insImgDur').value) || 4));
    $('#insImgDur').addEventListener('change', () => { const d = val(); $('#insImgDur').value = d; setDur(c, d); renderAll(); setPlayhead(); snapshot(); });
    if ($('#insImgAll')) $('#insImgAll').onclick = () => { const d = val(), fotos = state.video.filter((x) => (state.media[x.mediaId] || {}).kind === 'image'); fotos.forEach((x) => setDur(x, d)); renderAll(); setPlayhead(); snapshot(); const ov = state.video.some((x, i) => i && x.transition && x.transition.type && x.transition.type !== 'none'); toast(`Las ${fotos.length} fotos duran ahora ${String(d).replace('.', ',')} s cada una${ov ? `. El vídeo dura ${fmtLen(videoDur())} y no ${fmtLen(d * fotos.length)} porque, al fundirse, cada foto empieza a verse mientras se va la anterior` : ''}. Ctrl+Z para deshacer.`); };
  }
  if (isV && $('#insSpeed')) { let sp0 = c.speed || 1; $('#insSpeed').addEventListener('pointerdown', () => { sp0 = c.speed || 1; });
    $('#insSpeed').addEventListener('change', () => { const v = c.speed || 1; c.speed = sp0; speedRipple(c, () => { c.speed = v; }); sp0 = v; renderAll(); snapshot(); }); }
    bind('insCropX', 'insCropXV', (v) => c.cropX = v, (v) => Math.round(v * 100) + '%', true);
    if ($('#insAutoCrop')) $('#insAutoCrop').onclick = () => autoCropClips([c]);
    $$('[data-fitfix]', box).forEach((x) => x.onclick = () => { state.settings.fit = x.dataset.fitfix; applyFit(); renderInspector(); setPlayhead(); snapshot(); toast(x.dataset.fitfix === 'blur' ? 'Hecho: los huecos se rellenan con el propio vídeo desenfocado (para todo el proyecto).' : 'Hecho: los clips llenan la pantalla recortando los bordes. En cada clip puedes elegir qué parte se ve.'); });
    bind('insZoom', 'insZoomV', (v) => { c.zoom = v > 1.001 ? v : undefined; }, (v) => Math.round(v * 100) + '%', true);
    if ($('#insZoom')) $('#insZoom').addEventListener('change', () => renderInspector()); // aparecen/desaparecen los controles de centro
    bind('insZoomX', 'insZoomXV', (v) => c.zoomX = v, (v) => Math.round(v * 100) + '%', true);
    bind('insZoomY', 'insZoomYV', (v) => c.zoomY = v, (v) => Math.round(v * 100) + '%', true);
  } else {
    bind('insFin', 'insFinV', (v) => c.fadeIn = v, (v) => v.toFixed(1).replace('.', ',') + ' s');
    bind('insFout', 'insFoutV', (v) => c.fadeOut = v, (v) => v.toFixed(1).replace('.', ',') + ' s');
    $$('#insRole button').forEach((b) => {
      b.classList.toggle('on', b.dataset.v === role);
      b.onclick = () => { c.role = b.dataset.v; if (c.role === 'music' && c.ducking == null) c.ducking = true; renderTracks(); renderInspector(); snapshot(); };
    });
    if ($('#insDuck')) $('#insDuck').onchange = (e) => { c.ducking = e.target.checked; renderTracks(); snapshot(); };
    const setAfx = (preset, pan) => { const a = { preset, pan }; c.afx = (preset === 'none' && !pan) ? undefined : a; };
    $('#insAfx').value = (c.afx && (c.afx.preset || c.afx)) || 'none';
    $('#insAfx').onchange = (e) => { setAfx(e.target.value, (c.afx && c.afx.pan) || 0); renderTracks(); setPlayhead(); snapshot(); };
    $('#insPan').oninput = (e) => { setAfx((c.afx && c.afx.preset) || 'none', +e.target.value); $('#insPanV').textContent = panLabel(+e.target.value); setPlayhead(); };
    $('#insPan').onchange = () => snapshot();
  }
  if ($('#insFx')) $('#insFx').onclick = () => { openTab('fx'); renderFxPanel(); if (m.kind === 'image') setTimeout(() => { const mo = $('#fxMotion'); if (mo) mo.scrollIntoView({ block: 'center', behavior: 'smooth' }); }, 60); }; // en fotos lo que se busca es el movimiento
  if ($('#insTrans')) {
    $('#insTrans').value = (c.transition && c.transition.type) || 'none';
    if (c.transition && c.transition.type === 'crossfade') $('#insTrans').value = 'fade';
    $('#insTrans').onchange = (e) => { if (e.target.value === 'none') c.transition = null; else { c.transition = c.transition || { dur: 0.6 }; c.transition.type = e.target.value; } renderTracks(); renderRuler(); snapshot(); if (c.transition) seek(Math.max(0, videoStart(c.id) - 0.4)); };
    bind('insTransDur', 'insTransDurV', (v) => { if (c.transition) c.transition.dur = v; }, (v) => v.toFixed(1).replace('.', ',') + ' s');
  }
}
function renderProjectInspector(box) {
  $('#inspTitle').textContent = 'Formato del proyecto'; // mismo nombre que el botón y la ayuda
  const nTexts = (state.texts || []).length, nCaps = (state.captions && state.captions.items || []).length;
  box.innerHTML = `
    <div class="group">
      <div class="lbl">Nombre</div>
      <input type="text" id="prjName" value="${esc(state.name)}" style="width:100%" spellcheck="false">
    </div>
    <div class="group">
      <div class="lbl">Formato</div>
      <div class="aspect-pick" id="prjAspect">${ASPECTS.map(([v, a, s]) => { const [w, h] = v.split('x'); return `<button data-v="${v}"><span class="ar" style="aspect-ratio:${w}/${h}"></span>${a}<small>${s}</small></button>`; }).join('')}</div>
      <div class="lbl">Encuadre del vídeo</div>
      <div class="seg" id="prjFit"><button data-v="contain" title="Se ve entero, con barras negras si no encaja">Entero</button><button data-v="cover" title="Llena la pantalla recortando los bordes">Llenar</button><button data-v="blur" title="Se ve entero y el hueco se rellena con el mismo vídeo desenfocado (típico en Reels)">Desenfoque</button></div>
      <div class="muted small fit-hint">${{ contain: 'Se ve entero, con barras negras si no encaja.', cover: 'Llena la pantalla recortando los bordes.', blur: 'Se ve entero y el hueco lleva el vídeo desenfocado.' }[state.settings.fit || 'contain'] || ''}</div>
    </div>
    <div class="group">
      <div class="stat"><span>Duración</span><b>${fmtLen(totalDur())}</b></div>
      <div class="stat"><span>Clips de vídeo</span><b>${state.video.length}</b></div>
      <div class="stat"><span>Clips de audio</span><b>${state.audioLanes.flat().length}</b></div>
      <div class="stat"><span>Textos</span><b>${nTexts}</b></div>
      <div class="stat"><span>Subtítulos</span><b>${nCaps ? nCaps + ' líneas' : '—'}</b></div>
      <div class="stat"><span>Efectos de impacto</span><b>${(state.fx || []).length || '—'}</b></div>
      ${state.version ? `<div class="stat"><span>Versión</span><b>v${state.version}</b></div>` : ''}
      ${state.viralis ? `<div class="stat"><span>Origen</span><b>Noctguion</b></div>` : ''}
    </div>
    <div class="group">
      <div class="lbl">Look para todo el vídeo</div>
      <select id="prjLook" style="width:100%"><option value="">— (cada clip el suyo)</option>${Object.entries((CAT && CAT.looks) || {}).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('')}</select>
    </div>
    <div class="group hint">
      <span class="kbd">Espacio</span> reproducir · <span class="kbd">F</span> pantalla completa<br>
      <span class="kbd">←</span><span class="kbd">→</span> fotograma · <span class="kbd">J</span><span class="kbd">L</span> ±5 s<br>
      <span class="kbd">S</span> dividir · <span class="kbd">Z</span> ver todo · <span class="kbd">M</span> silenciar
    </div>`;
  const cur = `${state.settings.width}x${state.settings.height}`;
  $$('#prjAspect button').forEach((b) => { b.classList.toggle('on', b.dataset.v === cur); b.onclick = () => setAspect(b.dataset.v); });
  $$('#prjFit button').forEach((b) => { b.classList.toggle('on', b.dataset.v === (state.settings.fit || 'contain')); b.onclick = () => {
      state.settings.fit = b.dataset.v; applyFit(); renderInspector(); setPlayhead(); snapshot();
      const vids = state.video.filter((c) => { const m = state.media[c.mediaId]; return m && m.kind === 'video' && cropMatters(m); });
      if (b.dataset.v === 'cover' && vids.length) toast('Se recorta por los lados. ¿Que la IA ponga el encuadre donde está la acción en cada clip?', { action: { label: '🎯 Centrar en la acción', fn: () => autoCropClips(vids) }, ms: 10000 });
    }; });
  const looks = new Set(state.video.map((c) => (c.fx && c.fx.look) || 'none'));
  $('#prjLook').value = looks.size === 1 && state.video.length ? [...looks][0] : '';
  $('#prjLook').onchange = (e) => { if (!e.target.value) return; state.video.forEach((c) => { c.fx = { ...(c.fx || {}), look: e.target.value }; }); renderTracks(); setPlayhead(); snapshot(); toast('Look «' + CAT.looks[e.target.value] + '» aplicado a todos los clips.'); };
  const nm = $('#prjName');
  nm.onchange = async () => {
    const v = nm.value.trim() || 'Proyecto'; if (v === state.name) return;
    const old = state.filePath; state.name = v; $('#tbProject').textContent = v;
    const p = await saveProject(true, true); if (old && p && old !== p) caplis.deleteProject(old);
    toast('Proyecto renombrado.');
  };
}
function setAspect(v) {
  const [w, h] = v.split('x').map(Number);
  state.settings.width = w; state.settings.height = h;
  $('#stage').style.aspectRatio = `${w}/${h}`;
  const first = state.video[0] && state.media[state.video[0].mediaId];
  if (first) { state.settings.fit = 'contain'; autoFitIfNeeded(first); }
  applyFit(); renderInspector(); setPlayhead(); snapshot();
}

// ---------- Reproducción ----------
const preview = $('#preview');
let activeClipId = null;
// Fondo desenfocado (encuadre «Desenfoque»): se pinta el fotograma actual en un lienzo pequeño, el CSS lo difumina.
const bgImgs = {};
// el fotograma llega después de cambiar de clip: repintar el fondo cuando esté listo (si no, queda el del clip anterior)
for (const ev of ['loadeddata', 'seeked']) preview.addEventListener(ev, () => { if (state.settings && state.settings.fit === 'blur') drawBgBlur(clipAt(playT)); });
function drawBgBlur(hit) {
  const cv = $('#bgBlur'); if (!cv) return;
  const on = state.settings.fit === 'blur' && !!hit; cv.style.display = on ? '' : 'none'; if (!on) return;
  const m = state.media[hit.c.mediaId] || {}; let src = null, sw = 0, sh = 0;
  if (m.kind === 'image') { const im = bgImgs[m.thumb] || (bgImgs[m.thumb] = Object.assign(new Image(), { src: m.thumb || '' })); if (im.complete && im.naturalWidth) { src = im; sw = im.naturalWidth; sh = im.naturalHeight; } }
  else if (preview.readyState >= 2 && preview.videoWidth) { src = preview; sw = preview.videoWidth; sh = preview.videoHeight; }
  if (!src) return;
  const W = state.settings.width, H = state.settings.height; cv.width = 96; cv.height = Math.max(1, Math.round(96 * H / W));
  const k = Math.max(cv.width / sw, cv.height / sh), dw = sw * k, dh = sh * k;
  try { cv.getContext('2d').drawImage(src, (cv.width - dw) / 2, (cv.height - dh) / 2, dw, dh); } catch { /* fotograma aún no listo */ }
}
function setPlayhead() {
  // si al borrar el cursor queda más allá del final, se pone al final (en vez de un visor negro)
  if (!playing && totalDur() > 0 && playT > totalDur()) playT = totalDur();
  const t = playT, total = totalDur();
  const tc = document.getElementById('txCurT'); if (tc) tc.textContent = fmtT(t); // «se añade en el cursor (0:02)»
  $('#playhead').style.left = t * PPS + 'px';
  $('#tc').textContent = fmt(t); $('#tcTotal').textContent = fmt(total);
  { const el = $('#tcClip'), h = state.video.length > 1 && !state.carousel ? clipAt(Math.min(t, total - 1e-3)) : null; // con varios clips, «segundo 2 del vídeo X» no coincide con el contador
    if (el) { el.classList.toggle('hidden', !h); if (h) el.textContent = '· en ' + ((state.media[h.c.mediaId] || {}).name || 'el clip').replace(/\.[^.]+$/, '') + ': ' + fmtT(h.local); } }
  $('#scrubCur').textContent = fmtShort(t >= total - 0.05 ? Math.round(total) : t); $('#scrubTot').textContent = fmtShort(Math.round(total)); // total redondeado como el resto de duraciones (fmtLen)
  const pct = clamp(t / total, 0, 1) * 100;
  $('#scrubFill').style.width = pct + '%'; $('#scrubKnob').style.left = pct + '%';
  renderCaptionOverlay(); renderTextLayer(); renderPip();
  // justo al final se sigue viendo el último fotograma (no un visor negro)
  const lastV = state.video[state.video.length - 1], hit = clipAt(t) || (lastV && t >= videoDur() - 0.05 && t <= videoDur() + 0.05 ? { c: lastV, local: Math.max(lastV.in, lastV.out - 0.04) } : null);
  $('#stageEmpty').classList.toggle('hidden', state.video.length > 0);
  if (!state.video.length) { $('#stageEmptyTxt').textContent = state.carousel ? 'Pulsa «+ Imágenes» en el panel Carrusel (a la izquierda) para meter tus fotos' : 'Importa clips y arrástralos a la línea de tiempo'; $('#txCarNote').classList.toggle('hidden', !state.carousel); }
  else $('#txCarNote').classList.toggle('hidden', !state.carousel);
  previewEffects(t, hit);
  drawBgBlur(hit);
  if (hit) {
    const m = state.media[hit.c.mediaId] || {};
    if (activeClipId !== hit.c.id) {
      activeClipId = hit.c.id;
      if (m.url && preview.dataset.src !== m.url) { preview.src = m.url; preview.dataset.src = m.url; if (playing) preview.play().catch(() => {}); }
    }
    if (m.kind !== 'image') {
      const want = hit.local;
      if (Math.abs(preview.currentTime - want) > (playing ? 0.3 : 0.04)) preview.currentTime = want;
    }
    preview.playbackRate = hit.c.speed || 1;
    preview.style.objectPosition = `${(hit.c.cropX ?? 0.5) * 100}% 50%`;
    const useOverride = !!hit.c.audioOverride;
    preview.muted = previewMuted || !!hit.c.muted || useOverride;
    preview.volume = clamp((hit.c.volume ?? 1) * previewVol, 0, 1);
    if (m.kind === 'image') { preview.poster = m.thumb || ''; } else preview.removeAttribute('poster');
  } else { activeClipId = null; preview.removeAttribute('poster'); if (preview.dataset.src) { preview.removeAttribute('src'); preview.load(); preview.dataset.src = ''; } }
  syncPreviewAudio();
  highlightCurrentSub();
}

// ---------- Efectos en la vista previa (sin renderizar) ----------
const previewB = $('#previewB');
let activeBId = null;
function clipVisual(c, local, d, stageH) {
  const mt = FX.motionTransform(c.fx, local, d, state.settings.fps);
  return {
    filter: FX.cssFilter(c.fx, stageH, state.settings.height),
    opacity: FX.clipFadeOpacity(c.fx, local, d),
    scale: (mt ? mt.scale : 1) * (c.zoom || 1),
    origin: mt ? `${(mt.ox * 100).toFixed(2)}% ${(mt.oy * 100).toFixed(2)}%` : `${((c.zoomX ?? 0.5) * 100).toFixed(2)}% ${((c.zoomY ?? 0.5) * 100).toFixed(2)}%`,
    pos: `${(c.cropX ?? 0.5) * 100}% ${(c.cropY ?? 0.5) * 100}%`,
    rot: c.rotate || 0,
  };
}
function styleVideo(el, v, tr) {
  el.style.filter = [v.filter, tr && tr.filter].filter(Boolean).join(' ') || '';
  el.style.opacity = String(v.opacity * (tr ? tr.opacity : 1));
  el.style.transformOrigin = v.origin;
  const rot = v.rot || 0;
  if (rot % 180) { // girado de lado: el elemento se dimensiona al revés para que encaje igual que en el MP4
    const st = $('#stage'), W = st.clientWidth, H = st.clientHeight;
    Object.assign(el.style, { width: H + 'px', height: W + 'px', left: (W - H) / 2 + 'px', top: (H - W) / 2 + 'px', right: 'auto', bottom: 'auto' });
  } else if (el.style.width) Object.assign(el.style, { width: '', height: '', left: '', top: '', right: '', bottom: '' });
  el.style.transform = [tr && tr.transform, rot ? `rotate(${rot}deg)` : '', v.scale !== 1 ? `scale(${v.scale.toFixed(4)})` : ''].filter(Boolean).join(' ');
  el.style.clipPath = (tr && tr.clipPath) || '';
  el.style.zIndex = tr && tr.z != null ? String(tr.z) : '';
  el.style.objectPosition = v.pos;
}
function previewEffects(t, hit) {
  const stageH = $('#stage').clientHeight || 500;
  const L = videoLayout();
  const it = hit ? L.items.find((x) => x.c === hit.c) : null;
  let showB = false, trOverlay = null;
  if (it) {
    const local = t - it.start;
    const v = clipVisual(it.c, local, it.d, stageH);
    const idx = L.items.indexOf(it);
    let trIn = null;
    if (it.td > 0 && local < it.td && idx > 0) {
      // Transición: el clip saliente se ve debajo (previewB) y el entrante encima con su máscara/fundido.
      const prev = L.items[idx - 1]; const pm = state.media[prev.c.mediaId] || {};
      const type = it.c.transition.type === 'crossfade' ? 'fade' : it.c.transition.type;
      const s = FX.transitionStyle(type, clamp(local / it.td, 0, 1));
      trIn = s.inc; showB = true;
      if (activeBId !== prev.c.id) { activeBId = prev.c.id; if (pm.url && previewB.dataset.src !== pm.url) { previewB.src = pm.url; previewB.dataset.src = pm.url; } }
      previewB.poster = pm.kind === 'image' ? (pm.thumb || '') : '';
      if (pm.kind !== 'image') {
        const want = prev.c.in + (t - prev.start) * (prev.c.speed || 1);
        if (Math.abs(previewB.currentTime - want) > (playing ? 0.3 : 0.04)) previewB.currentTime = want;
        previewB.playbackRate = prev.c.speed || 1;
        if (playing && previewB.paused) previewB.play().catch(() => {}); else if (!playing && !previewB.paused) previewB.pause();
      }
      styleVideo(previewB, clipVisual(prev.c, t - prev.start, prev.d, stageH), s.out);
      trOverlay = s.overlay;
    }
    styleVideo(preview, v, trIn);
    const ol = FX.overlayLevels(it.c.fx);
    $('#fxVignette').style.opacity = ol.vignette; $('#fxGrain').style.opacity = (ol.grain * 0.55).toFixed(3);
    if (ol.grain) $('#fxGrain').style.backgroundPosition = `${Math.floor(Math.random() * 200)}px ${Math.floor(Math.random() * 200)}px`;
  }
  if (!showB) { previewB.classList.add('off'); if (!previewB.paused) previewB.pause(); activeBId = null; } else previewB.classList.remove('off');
  // Impactos sobre toda la imagen
  const st = FX.impactState(state.fx, t);
  const wrap = $('#vidWrap');
  if (st.rgb) {
    // Separación RGB real (filtro SVG): el canal rojo y el azul se desplazan en sentidos opuestos.
    const k = stageH / state.settings.height;
    $('#fxRgbR').setAttribute('dx', (st.rgb * k).toFixed(1)); $('#fxRgbB').setAttribute('dx', (-st.rgb * k).toFixed(1));
    st.filter.unshift('url(#fxRgb)');
  }
  wrap.style.filter = st.filter.join(' ');
  wrap.style.transform = (st.scale !== 1 || st.tx || st.ty) ? `translate(${st.tx.toFixed(2)}%, ${st.ty.toFixed(2)}%) scale(${st.scale.toFixed(4)})` : '';
  const fl = $('#fxFlash'), imp = Math.max(st.flash, st.black);
  if (trOverlay && trOverlay.opacity > imp) { fl.style.background = trOverlay.color; fl.style.opacity = String(trOverlay.opacity); }
  else { fl.style.background = st.black > st.flash ? '#000' : (st.flashColor || '#fff'); fl.style.opacity = String(imp); }
  if (st.vignette) $('#fxVignette').style.opacity = Math.max(+$('#fxVignette').style.opacity || 0, st.vignette);
}

// Mezcla de audio en la vista previa: pistas de audio + voz mejorada de clips de vídeo + ducking.
const audioPool = new Map();
function syncPreviewAudio() {
  const clips = [];
  state.audioLanes.forEach((lane) => lane.forEach((c) => clips.push({ key: c.id, start: c.start, inPt: c.in, dur: c.out - c.in, vol: c.volume ?? 1, muted: c.muted, path: c.mediaId, role: roleOf(c), ducking: c.ducking, fadeIn: c.fadeIn, fadeOut: c.fadeOut, afx: c.afx })));
  for (const it of videoLayout().items) {
    const c = it.c;
    if (c.audioOverride && !c.muted) clips.push({ key: c.id + ':ov', start: it.start, inPt: c.in, dur: it.d, vol: c.volume ?? 1, path: c.audioOverride, role: 'voice', rate: c.speed || 1 });
  }
  const voiceActive = clips.some((c) => c.role === 'voice' && !c.muted && playT >= c.start && playT < c.start + c.dur);
  const activeKeys = new Set();
  for (const c of clips) {
    const active = playing && playT >= c.start && playT < c.start + c.dur && !c.muted;
    if (!active) continue;
    const m = state.media[c.path]; if (!m || !m.url) continue;
    activeKeys.add(c.key);
    let el = audioPool.get(c.key);
    if (!el) { el = new Audio(); el.preload = 'auto'; audioPool.set(c.key, el); }
    if (el._url !== m.url) { el.src = m.url; el._url = m.url; }
    try { FX.routeAudio(el, c.afx); } catch {}
    let g = c.vol;
    const local = playT - c.start;
    if (c.fadeIn > 0 && local < c.fadeIn) g *= local / c.fadeIn;
    if (c.fadeOut > 0 && c.dur - local < c.fadeOut) g *= (c.dur - local) / c.fadeOut;
    if (c.role === 'music' && c.ducking && voiceActive) g *= 0.25;
    el.volume = clamp(g * previewVol, 0, 1); el.muted = previewMuted;
    el.playbackRate = c.rate || 1;
    const want = c.inPt + local * (c.rate || 1);
    if (Math.abs(el.currentTime - want) > 0.3) el.currentTime = want;
    if (el.paused) el.play().catch(() => {});
  }
  for (const [key, el] of audioPool) if (!activeKeys.has(key) && !el.paused) el.pause();
}
function stopPreviewAudio() { for (const [, el] of audioPool) { try { el.pause(); } catch {} } }
function tick(ts) {
  if (!playing) return;
  const dt = Math.min(0.1, (ts - lastTick) / 1000); lastTick = ts;
  playT += dt;
  if (playT >= totalDur()) { playT = totalDur(); pause(); }
  setPlayhead(); followPlayhead(); rafId = requestAnimationFrame(tick);
}
function followPlayhead() {
  const sc = $('#tlScroll'); const x = playT * PPS;
  if (x < sc.scrollLeft || x > sc.scrollLeft + sc.clientWidth - 60) sc.scrollLeft = Math.max(0, x - 80);
}
function play() {
  if (playing || !state.video.length && !state.audioLanes.flat().length) return;
  if (playT >= totalDur() - 0.01) playT = 0;
  playing = true; $('#btnPlay').classList.add('playing'); $('#stage').classList.remove('paused-hint'); flashBigPlay();
  lastTick = performance.now(); setPlayhead(); preview.play().catch(() => {}); rafId = requestAnimationFrame(tick);
}
function pause() { $('#stage').classList.add('paused-hint'); if (!playing) { stopPreviewAudio(); return; } playing = false; $('#btnPlay').classList.remove('playing'); cancelAnimationFrame(rafId); preview.pause(); previewB.pause(); for (const v of pipEls.values()) v.pause(); stopPreviewAudio(); flashBigPlay(); }
function togglePlay() { playing ? pause() : play(); }
function seek(t) { playT = clamp(t, 0, totalDur()); setPlayhead(); if ($('#tlScroll')) followPlayhead(); } // si el cursor salta fuera de la vista, la línea de tiempo lo sigue
let bigT;
function flashBigPlay() {
  const b = $('#bigPlay'); b.innerHTML = icon(playing ? 'play' : 'pause'); b.classList.add('show');
  clearTimeout(bigT); bigT = setTimeout(() => b.classList.remove('show'), 450);
}
function setPreviewMute(m) { previewMuted = m; $('#btnMute').classList.toggle('muted', m); setPlayhead(); }

// Barra de reproducción sobre el vídeo (aparece al pasar el ratón)
function initScrub() {
  const track = $('#scrubTrack'), scrub = $('#scrub');
  const tAt = (x) => clamp((x - track.getBoundingClientRect().left) / track.clientWidth, 0, 1) * totalDur();
  track.addEventListener('mousemove', (e) => {
    const t = tAt(e.clientX), pct = t / totalDur() * 100;
    $('#scrubHover').style.width = pct + '%'; $('#scrubTip').style.left = pct + '%'; $('#scrubTip').textContent = fmtShort(t);
  });
  track.addEventListener('mouseleave', () => { $('#scrubHover').style.width = '0'; });
  track.addEventListener('mousedown', (e) => {
    e.stopPropagation(); e.preventDefault();
    const wasPlaying = playing; if (wasPlaying) pause();
    scrub.classList.add('dragging'); seek(tAt(e.clientX));
    const mv = (ev) => { const t = tAt(ev.clientX); seek(t); $('#scrubTip').style.left = (t / totalDur() * 100) + '%'; $('#scrubTip').textContent = fmtShort(t); };
    const up = () => { document.removeEventListener('mousemove', mv); document.removeEventListener('mouseup', up); scrub.classList.remove('dragging'); if (wasPlaying) play(); };
    document.addEventListener('mousemove', mv); document.addEventListener('mouseup', up);
  });
  scrub.addEventListener('click', (e) => e.stopPropagation());
  // Clic en el vídeo: reproducir/pausar. Doble clic: pantalla completa.
  $('#stage').addEventListener('click', (e) => { if (e.target.closest('.text-item, .scrub, .fs-exit, .ver-banner')) return; togglePlay(); });
  $('#stage').addEventListener('dblclick', (e) => { if (e.target.closest('.text-item, .scrub')) return; caplis.winFullscreen(); });
}

// Línea de tiempo: cursor fantasma con tiempo al pasar el ratón + clic/arrastre en la regla.
function initTimelineHover() {
  const sc = $('#tlScroll'), hl = $('#hoverline');
  sc.addEventListener('mousemove', (e) => {
    const x = e.clientX - $('#tlInner').getBoundingClientRect().left;
    if (x < 0) { hl.style.display = 'none'; return; }
    hl.style.display = 'block'; hl.style.left = x + 'px'; $('#hoverTime').textContent = fmt(x / PPS);
  });
  sc.addEventListener('mouseleave', () => { hl.style.display = 'none'; });
  const ruler = $('#ruler');
  const seekFromEvent = (e) => seek((e.clientX - ruler.getBoundingClientRect().left) / PPS);
  ruler.addEventListener('mousedown', (e) => { seekFromEvent(e); const mv = (ev) => seekFromEvent(ev); const up = () => { document.removeEventListener('mousemove', mv); document.removeEventListener('mouseup', up); }; document.addEventListener('mousemove', mv); document.addEventListener('mouseup', up); });
  $('.ph-knob').addEventListener('mousedown', (e) => { e.preventDefault(); const mv = (ev) => seekFromEvent(ev); const up = () => { document.removeEventListener('mousemove', mv); document.removeEventListener('mouseup', up); }; document.addEventListener('mousemove', mv); document.addEventListener('mouseup', up); });
  // Ctrl + rueda = zoom
  sc.addEventListener('wheel', (e) => { if (!e.ctrlKey) return; e.preventDefault(); setZoom(PPS * (e.deltaY < 0 ? 1.2 : 1 / 1.2), e.clientX); }, { passive: false });
}
function setZoom(v, anchorX) {
  const sc = $('#tlScroll');
  const ax = anchorX != null ? anchorX - sc.getBoundingClientRect().left : sc.clientWidth / 2;
  const tAnchor = (sc.scrollLeft + ax) / PPS;
  PPS = clamp(v, 2, 400); $('#zoom').value = PPS;
  renderRuler(); renderTracks(); setPlayhead();
  sc.scrollLeft = Math.max(0, tAnchor * PPS - ax);
}
function zoomFit() { setZoom(Math.max(2, ($('#tlScroll').clientWidth - 60) / totalDur())); $('#tlScroll').scrollLeft = 0; }

// ---------- Edición ----------
function splitAtPlayhead() {
  const sel = selectedClip();
  let did = false;
  if (sel && state.sel.kind === 'video') {
    const start = videoStart(sel.id), d = clipDur(sel);
    if (playT > start + 0.05 && playT < start + d - 0.05) {
      const localCut = sel.in + (playT - start) * (sel.speed || 1);
      const idx = state.video.findIndex((c) => c.id === sel.id);
      state.video.splice(idx + 1, 0, { ...sel, id: uid(), in: localCut, transition: null }); sel.out = localCut; did = true;
    } else { // el clip elegido no está bajo el cursor: se corta el que sí lo está
      const hit = clipAt(playT), hs = hit && videoStart(hit.c.id);
      if (hit && playT > hs + 0.05 && playT < hs + clipDur(hit.c) - 0.05) { const idx = state.video.indexOf(hit.c); state.video.splice(idx + 1, 0, { ...hit.c, id: uid(), in: hit.local, transition: null }); hit.c.out = hit.local; did = true; select('video', hit.c.id); }
    }
  } else {
    // Sin selección: corta el clip de vídeo bajo el cursor y los audios que crucen
    const hit = !sel ? clipAt(playT) : null;
    if (hit) {
      const start = videoStart(hit.c.id);
      if (playT > start + 0.05 && playT < start + clipDur(hit.c) - 0.05) {
        const idx = state.video.indexOf(hit.c);
        state.video.splice(idx + 1, 0, { ...hit.c, id: uid(), in: hit.local, transition: null }); hit.c.out = hit.local; did = true;
      }
    }
    for (const lane of state.audioLanes) for (const c of [...lane]) {
      if (sel && c.id !== sel.id) continue;
      const s = c.start, e = c.start + (c.out - c.in);
      if (playT > s + 0.05 && playT < e - 0.05) { const cut = c.in + (playT - s); lane.push({ ...c, id: uid(), in: cut, start: playT, fadeIn: 0 }); c.out = cut; c.fadeOut = 0; did = true; }
    }
  }
  if (did) { renderAll(); snapshot(); } else toast('Para dividir, haz clic en la regla de tiempo justo donde quieras cortar (encima de un clip) y pulsa Dividir o la tecla S.');
}
function deleteSelected() {
  const s = state.sel; if (!s) { toast('Selecciona un clip para eliminarlo.'); return; }
  // qué se borra, para avisar (y poder deshacer) por si no era lo que se quería
  const what = (() => { if (s.kind === 'text') { const t = (state.texts || []).find((x) => x.id === s.id); return t ? (t.img ? 'la imagen «' + ((state.media[t.img] || {}).name || '') + '»' : 'el texto «' + String(t.text).slice(0, 30) + '»') : 'el texto'; } if (s.kind === 'fx') return 'el efecto'; const c = s.kind === 'video' ? state.video.find((x) => x.id === s.id) : (state.audioLanes[s.lane] || []).find((x) => x.id === s.id); if (!c) return 'el clip'; const md = state.media[c.mediaId] || {}, nm = '«' + (md.name || 'clip') + '»'; const part = md.kind !== 'image' && md.duration && (c.in > 0.05 || c.out < md.duration - 0.05); return part ? `un trozo de ${fmtDur((c.out - c.in) / (c.speed || 1))} de ${nm}` : nm; })();
  const told = () => toast('Eliminado ' + what + '.', { action: { label: 'Deshacer', fn: undo } });
  if (s.kind === 'video') {
    // Borrar un plano «en cadena»: lo que va después (voces, subtítulos, textos) se adelanta con el vídeo.
    // Con transiciones de por medio los tramos se solapan: entonces solo se quita el plano.
    const it = videoLayout().items.find((x) => x.c.id === s.id), next = state.video[state.video.findIndex((c) => c.id === s.id) + 1];
    if (it && !it.td && !(next && next.transition && next.transition.type)) rippleCut(it.start, it.start + it.d);
    else state.video = state.video.filter((c) => c.id !== s.id);
  }
  else if (s.kind === 'fx') { state.fx = state.fx.filter((f) => f.id !== s.id); renderFxPanel(); }
  else if (s.kind === 'text') { selText = s.id; deleteText(); told(); return; }
  else state.audioLanes[s.lane] = state.audioLanes[s.lane].filter((c) => c.id !== s.id);
  state.sel = null; renderAll(); snapshot(); told();
}

// ---------- Menú contextual (clic derecho) y acciones rápidas de clip ----------
function ctxMenu(x, y, items) {
  $('#ctxMenu')?.remove();
  const m = document.createElement('div'); m.id = 'ctxMenu'; m.className = 'ctx-menu';
  for (const it of items) {
    if (it === '-') { m.insertAdjacentHTML('beforeend', '<div class="ctx-sep"></div>'); continue; }
    if (it.row) { // fila de botones pequeños (p. ej. velocidades)
      const r = document.createElement('div'); r.className = 'ctx-row';
      r.innerHTML = `<span>${esc(it.label)}</span>` + it.row.map((b, i) => `<button data-i="${i}" class="${b.on ? 'on' : ''}">${esc(b.label)}</button>`).join('');
      $$('button', r).forEach((b) => b.onclick = () => { close(); it.row[+b.dataset.i].action(); });
      m.append(r); continue;
    }
    const b = document.createElement('button'); b.className = 'ctx-item' + (it.danger ? ' danger' : '');
    b.disabled = !!it.disabled; if (it.title) b.title = it.title;
    b.innerHTML = `<span>${esc(it.label)}</span>${it.kbd ? `<kbd>${esc(it.kbd)}</kbd>` : ''}`;
    b.onclick = () => { close(); it.action(); };
    m.append(b);
  }
  document.body.append(m);
  const r = m.getBoundingClientRect();
  m.style.left = Math.min(x, window.innerWidth - r.width - 8) + 'px';
  m.style.top = Math.min(y, window.innerHeight - r.height - 8) + 'px';
  function close() { m.remove(); document.removeEventListener('mousedown', outside, true); window.removeEventListener('blur', close); document.removeEventListener('keydown', onEsc, true); }
  function outside(e) { if (!m.contains(e.target)) close(); }
  function onEsc(e) { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } }
  setTimeout(() => { document.addEventListener('mousedown', outside, true); window.addEventListener('blur', close); document.addEventListener('keydown', onEsc, true); }, 0);
}
function duplicateSelected() {
  const s = state.sel; if (!s) { toast('Selecciona un clip para duplicarlo.'); return; }
  if (s.kind === 'video') { const i = state.video.findIndex((c) => c.id === s.id); if (i < 0) return; const n = { ...structuredClone(state.video[i]), id: uid(), transition: null }; state.video.splice(i + 1, 0, n); select('video', n.id); }
  else if (s.kind === 'text') { const t = (state.texts || []).find((x) => x.id === s.id); if (!t) return; const d = t.end - t.start; const n = { ...structuredClone(t), id: uid(), start: t.end, end: t.end + d }; state.texts.push(n); renderTextLayer(); selectText(n.id); }
  else if (s.kind === 'fx') { const f = (state.fx || []).find((x) => x.id === s.id); if (!f) return; state.fx.push({ ...structuredClone(f), id: uid(), start: f.start + (f.dur || 0.4) + 0.1 }); }
  else { const lane = state.audioLanes[s.lane]; const c = lane && lane.find((x) => x.id === s.id); if (!c) return; const n = { ...structuredClone(c), id: uid(), start: c.start + (c.out - c.in) }; const l = freeLaneAt(n.start, n.out - n.in); state.audioLanes[l].push(n); select('audio', n.id, l); }
  renderAll(); snapshot(); toast('Duplicado.');
}
// Dividir por escenas: corta el clip en cada cambio de plano (vídeos largos o ya montados)
async function splitScenes(c) {
  const m = state.media[c.mediaId]; if (!m || m.kind !== 'video') return;
  const sp = c.speed || 1;
  showJob('Buscando cambios de escena en ' + m.name + '…', false);
  let times;
  try { times = await caplis.scenes(m.path, c.in, c.out - c.in); } catch (e) { toast('No se pudieron buscar los cambios de escena: ' + cleanErr(e), { err: true }); return; } finally { hideJob(); }
  times = times.filter((t) => t > c.in + 0.3 && t < c.out - 0.3);
  if (!times.length) { toast('No se encontraron cambios de escena claros en este clip.'); return; }
  const idx = state.video.indexOf(c); const parts = [];
  let a = c.in;
  for (const t of [...times, c.out]) { parts.push({ ...structuredClone(c), id: parts.length ? uid() : c.id, in: a, out: t, transition: parts.length ? null : c.transition }); a = t; }
  state.video.splice(idx, 1, ...parts); void sp;
  renderAll(); setPlayhead(); snapshot();
  toast(`Dividido en ${parts.length} clips, uno por escena. Borra los que sobren con Supr.`);
}
// los trozos que vienen del mismo archivo (p. ej. tras cortar o resumir) tienen la misma luz: se arreglan juntos
const sameSource = (c) => state.video.filter((x) => x.mediaId === c.mediaId);
// «Arreglar luz y color»: mide el clip (lib/autolight.js) y pone brillo, contraste y saturación prudentes.
async function autoLightClips(list, quiet) {
  list = list.filter((c) => { const m = state.media[c.mediaId]; return m && (m.kind === 'video' || m.kind === 'image'); });
  if (!list.length) return;
  showJob(list.length > 1 ? `Mirando la luz de ${list.length} clips…` : 'Mirando la luz y el color…', false);
  let done = 0, changed = 0, what = new Set(), failed = false, maxed = false;
  try {
    for (const c of list) {
      const m = state.media[c.mediaId];
      const r = await caplis.autolight(m.path, c.in || 0, (c.out - c.in) || 0, m.kind === 'image');
      done++; $('#jobBar').style.width = Math.round(done / list.length * 100) + '%';
      if (!r) continue;
      const fx = { ...(c.fx || {}) };
      for (const k of ['brightness', 'contrast', 'saturation']) { const def = CAT.adjust[k] ? CAT.adjust[k].def : (k === 'brightness' ? 0 : 1); if (r[k] !== def) fx[k] = r[k]; } // si no hace falta tocarlo, se respeta lo que hubiera puesto el usuario
      if (r.what.length) { changed++; r.what.forEach((w) => what.add(w)); }
      if (r.brightness >= 0.2) maxed = true; // llegó al tope de luz
      c.fx = Object.keys(fx).length ? fx : undefined;
    }
  } catch (e) { failed = true; toast('No se pudo mirar la luz: ' + cleanErr(e), { err: true }); } finally { hideJob(); }
  if (failed && !done) return;
  renderFxPanel(); renderTracks(); setPlayhead(); snapshot();
  const others = state.video.filter((x) => !list.includes(x) && state.media[x.mediaId] && state.media[x.mediaId].kind !== 'audio');
  const act = others.length ? { action: { label: 'Hacerlo también en los demás clips', fn: () => autoLightClips(state.video.slice()) }, ms: 14000 } : {};
  toast(changed ? `Luz y color arreglados (${[...what].join(', ')}${list.length > 1 ? ` en ${changed} trozo${changed > 1 ? 's' : ''}` : ''}). Lo ves en los deslizadores de Efectos; Ctrl+Z para deshacer.${maxed ? ' Estaba muy oscuro: he subido la luz lo máximo sin lavar los negros; si lo quieres más claro, sube «Brillo» a mano.' : ''}` : (list.length > 1 ? 'Todos los clips ya tenían buena luz: no he tocado nada.' : 'Este clip ya tiene buena luz y color: no he tocado nada.'), act);
}
// Encuadre automático: en «Llenar», cada clip se recorta por donde hay más movimiento (lib/autocrop.js, local).
const cropMatters = (m) => m && m.width && m.height && Math.abs(m.width / m.height - state.settings.width / state.settings.height) > 0.05;
async function autoCropClips(list) {
  if (!list.length) return;
  showJob(list.length > 1 ? `Buscando la acción en ${list.length} clips…` : 'Buscando dónde está la acción…', false);
  let done = 0, moved = 0, failed = false;
  try {
    for (const c of list) {
      const m = state.media[c.mediaId]; if (!m || m.kind !== 'video') continue;
      const r = await caplis.autocrop(m.path, c.in, c.out - c.in, m.width, m.height, state.settings.width, state.settings.height);
      if (r) { if (Math.abs((r.cropX ?? 0.5) - (c.cropX ?? 0.5)) > 0.02 || Math.abs((r.cropY ?? 0.5) - (c.cropY ?? 0.5)) > 0.02) moved++; c.cropX = r.cropX; c.cropY = r.cropY; }
      done++; $('#jobBar').style.width = Math.round(done / list.length * 100) + '%';
    }
  } catch (e) { failed = true; toast('No se pudo buscar la acción: ' + cleanErr(e), { err: true }); } finally { hideJob(); }
  if (failed && !done) return;
  if (!done) { toast('Solo funciona con vídeos (en las fotos mueve el encuadre a mano).'); return; }
  renderInspector(); setPlayhead(); snapshot();
  if (failed) return;
  toast(moved ? `Encuadre puesto donde hay acción (${moved} de ${done} clip${done > 1 ? 's' : ''}). Puedes afinarlo con «Encuadre».` : 'Revisado: la acción ya está en el centro, así que no hacía falta mover nada. Si quieres otro, cámbialo en «Encuadre».');
}
// Resumen automático: de un clip largo se queda con sus momentos de más energía de sonido (≈target s) y quita el
// resto con el corte en cadena (subtítulos, voces y textos siguen cuadrando). Ctrl+Z lo deshace.
async function highlightClip(c, target = 30) {
  const m = state.media[c.mediaId]; if (!m || m.kind !== 'video') return;
  const sp = c.speed || 1, motion = !m.hasAudio; // sin sonido (dron, deporte grabado sin audio): manda el movimiento
  showJob('Buscando los mejores momentos de ' + m.name + '…', false);
  let hl;
  try { hl = await caplis.highlights(m.path, c.in, c.out - c.in, target * sp, motion); } catch (e) { toast('No se pudo hacer el resumen: ' + cleanErr(e), { err: true }); return; } finally { hideJob(); }
  if (!hl.length) { toast('No he encontrado momentos destacados.'); return; }
  const S = videoStart(c.id), T = (x) => S + (x - c.in) / sp, gaps = [];
  let a = c.in;
  for (const [x, y] of hl) { if (x - a > 0.05) gaps.push([a, x]); a = y; }
  if (c.out - a > 0.05) gaps.push([a, c.out]);
  for (const [x, y] of gaps.reverse()) rippleCut(T(x), T(y));
  renderAll(); setPlayhead(); snapshot();
  toast(`Resumen hecho: ${Math.round(hl.reduce((s, [x, y]) => s + y - x, 0) / sp)} s con los ${hl.length} momentos ${motion ? 'con más movimiento' : 'de más sonido (risas, gritos, acción)'}, tomados de ${hl.slice(0, 5).map(([x]) => fmtShort(x)).join(', ')}${hl.length > 5 ? ' y más' : ''}. Cada uno es un trozo: bórralo o alárgalo como quieras. Ctrl+Z vuelve al clip entero.`, { ms: 14000 });
}
// Copiar y pegar (Ctrl+C / Ctrl+V): el clip, texto o imagen seleccionado se pega en el cursor; sirve entre proyectos.
let clipBoard = null;
function copySelected() {
  const s = state.sel; if (!s) { toast('Selecciona un clip para copiarlo.'); return; }
  let item = null;
  if (s.kind === 'video') item = state.video.find((c) => c.id === s.id);
  else if (s.kind === 'text') item = (state.texts || []).find((x) => x.id === s.id);
  else if (s.kind === 'audio') item = state.audioLanes.flat().find((c) => c.id === s.id);
  if (!item) return;
  const mid = item.mediaId || item.img;
  clipBoard = { kind: s.kind, item: structuredClone(item), media: mid && state.media[mid] ? structuredClone(state.media[mid]) : null };
  toast('Copiado. Ctrl+V lo pega donde esté el cursor.');
}
function pasteClip() {
  if (!clipBoard) { toast('Primero copia algo (Ctrl+C).'); return; }
  const { kind, item, media } = clipBoard; const n = { ...structuredClone(item), id: uid() };
  if (media && !state.media[media.path]) state.media[media.path] = structuredClone(media);
  const at = Math.round(playT * 10) / 10;
  if (kind === 'video') {
    n.transition = null;
    const L = videoLayout(); const cur = L.items.find((x) => playT >= x.start && playT < x.start + x.d);
    const i = cur ? state.video.indexOf(cur.c) + 1 : state.video.length; state.video.splice(i, 0, n); select('video', n.id);
  } else if (kind === 'text') { const d = n.end - n.start; n.start = at; n.end = at + d; state.texts = state.texts || []; state.texts.push(n); renderTextLayer(); selectText(n.id); }
  else { n.start = at; const l = freeLaneAt(at, (n.out - n.in) / (n.speed || 1)); state.audioLanes[l].push(n); select('audio', n.id, l); }
  renderMedia(); renderAll(); snapshot(); toast('Pegado.');
}
// El sonido de un clip de vídeo pasa a su propia pista de audio (para moverlo, recortarlo o ponerle efecto aparte)
function detachAudio(c) {
  const m = state.media[c.mediaId]; if (!m || !m.hasAudio) return;
  const start = videoStart(c.id);
  const role = m.isVoice ? 'voice' : 'sfx';
  const n = { id: uid(), mediaId: c.mediaId, in: c.in, out: c.out, start, volume: c.volume ?? 1, fadeIn: 0, fadeOut: 0, role };
  if ((c.speed || 1) !== 1) { toast('Pon la velocidad a 1× antes de separar el audio.', { err: true }); return; }
  const l = freeLaneAt(start, c.out - c.in); state.audioLanes[l].push(n); c.muted = true;
  renderAll(); snapshot(); toast('Audio separado: ahora está en «Audio ' + (l + 1) + '». El clip de vídeo queda en silencio.');
}
// Congela el fotograma del cursor durante 2 s (divide el clip e inserta la imagen)
async function freezeFrame() {
  const hit = clipAt(playT); if (!hit) { toast('Pon el cursor sobre un clip de vídeo.'); return; }
  const m = state.media[hit.c.mediaId]; if (!m || m.kind !== 'video') { toast('Solo se puede congelar un clip de vídeo.'); return; }
  try {
    const png = await caplis.grabFrame(m.path, hit.local);
    const info = await importMedia(png); state.media[info.path] = info;
    const start = videoStart(hit.c.id); let idx = state.video.indexOf(hit.c);
    if (playT > start + 0.05 && playT < start + clipDur(hit.c) - 0.05) { state.video.splice(idx + 1, 0, { ...hit.c, id: uid(), in: hit.local, transition: null }); hit.c.out = hit.local; }
    else if (playT <= start + 0.05) idx -= 1;
    state.video.splice(idx + 1, 0, { id: uid(), mediaId: info.path, in: 0, out: 2, speed: 1, volume: 1, muted: false, fx: hit.c.fx ? structuredClone(hit.c.fx) : undefined, cropX: hit.c.cropX, cropY: hit.c.cropY, rotate: hit.c.rotate, zoom: hit.c.zoom, zoomX: hit.c.zoomX, zoomY: hit.c.zoomY });
    renderMedia(); renderAll(); snapshot(); toast('Imagen congelada 2 s. Alarga o acorta el clip arrastrando su borde.');
  } catch (e) { toast('No se pudo congelar: ' + cleanErr(e), { err: true }); }
}
// Hashtags sin IA externa: las palabras con más peso de los subtítulos, textos y nombre del proyecto + los de la red.
const STOP_ES = new Set('para pero porque como cuando donde este esta esto estos estas aqui alli algo alguien todo todos toda todas muy mucho mucha poco otra otro otros otras entre desde hasta sobre sino tambien solo cada nada ahora luego bueno vale pues entonces aunque mientras despues antes siempre nunca tiene tienen tengo hacer hace hecho hemos habia haber estar estoy estamos eres ser somos fue fueron sido vamos vais van voy dice dicho cosa cosas veces mismo misma ellos ellas nosotros vosotros usted ustedes nuestro nuestra vuestro suyo suya mio tuyo esos esas aquel aquella menos mejor peor pasa pasar paso tanto tanta bien hola gracias claro that this with from have your what just like'.split(' '));
function suggestHashtags() {
  const src = [...((state.captions && state.captions.items) || []).map((c) => c.text), ...(state.texts || []).filter((t) => !t.img).map((t) => t.text), (state.name || '').replace(/\d+/g, ''), ...state.video.map((c) => ((state.media[c.mediaId] || {}).name || '').replace(/\.[^.]+$/, '').replace(/[\d_-]+/g, ' '))].join(' ');
  const cnt = new Map();
  for (const w of src.toLowerCase().normalize('NFC').match(/[a-záéíóúüñ]{4,}/g) || []) if (!(w.length >= 6 && /(amos|emos|imos|áis|éis|aos|eos)$/.test(w)) && !STOP_ES.has(w.normalize('NFD').replace(/[\u0300-\u036f]/g, ''))) cnt.set(w, (cnt.get(w) || 0) + 1);
  const words = [...cnt].sort((a, b) => b[1] - a[1] || b[0].length - a[0].length).slice(0, 6).map(([w]) => '#' + w.replace(/[áéíóúü]/g, (c) => 'aeiouu'['áéíóúü'.indexOf(c)])); // sin tildes (#epico): así se buscan en redes; la ñ se queda
  if (!words.length) return [];
  const { width: w, height: h } = state.settings; // los de la red, según el formato
  return [...words, ...(h > w * 1.4 ? ['#reels', '#tiktok', '#parati'] : h >= w ? ['#instagram', '#reels'] : ['#youtube', '#video'])];
}
// Transición de entrada de un clip (con el anterior); '' = corte seco
function setTransition(c, type) {
  if (!type) c.transition = null; else c.transition = { dur: (c.transition && c.transition.dur) || 0.6, ...(c.transition || {}), type };
  renderAll(); setPlayhead(); snapshot();
  if (type) seek(Math.max(0, videoStart(c.id) - 0.4));
}
function transitionsAll(type = 'fade') {
  if (state.video.length < 2) { toast('Hace falta más de un clip para poner transiciones.'); return; }
  const list = state.video.slice(1).filter((c) => !c.transition || !c.transition.type || c.transition.type === 'none'); // respeta las que ya elegiste
  if (!list.length) { toast('Todas las uniones ya tienen transición. Cámbiala con el botón ⇄ de cada unión en la línea de tiempo.'); return; }
  list.forEach((c) => { c.transition = { dur: 0.6, type }; });
  renderAll(); setPlayhead(); snapshot();
  toast(`Fundido puesto en ${list.length > 1 ? 'las ' + list.length + ' uniones' : 'la unión'} entre clips. Para cambiar una, pulsa su ⇄ en la línea de tiempo. Ctrl+Z para quitarlo.`);
}
// Alarga el final del vídeo `secs` segundos: congela su última imagen (o alarga la última foto).
async function holdLastFrame(secs) {
  const last = state.video[state.video.length - 1]; if (!last) return;
  const prevEnd = videoDur();
  const m = state.media[last.mediaId] || {};
  try {
    if (m.kind === 'image') last.out += secs * (last.speed || 1);
    else {
      // el último fotograma real puede estar algo antes del final que dice el archivo: se prueba un poco antes
      let png = null, err = null;
      for (const back of [0.05, 0.25, 0.6, 1.2]) { try { png = await caplis.grabFrame(m.path, Math.max(last.in, last.out - back)); break; } catch (e) { err = e; } }
      if (!png) throw err;
      const info = await importMedia(png); state.media[info.path] = info;
      state.video.push({ id: uid(), mediaId: info.path, in: 0, out: +secs.toFixed(2), speed: 1, volume: 1, muted: false, fx: last.fx ? structuredClone(last.fx) : undefined, cropX: last.cropX, cropY: last.cropY, rotate: last.rotate, zoom: last.zoom, zoomX: last.zoomX, zoomY: last.zoomY });
      renderMedia();
    }
    fitMusicToVideo(prevEnd); renderAll(); setPlayhead(); snapshot();
    toast(`El vídeo dura ahora ${fmtLen(videoDur())}: la última imagen se queda quieta hasta el final.`);
  } catch (e) { toast('No se pudo alargar: ' + cleanErr(e), { err: true }); }
}
// Quitar silencios: trocea el clip y deja solo las partes con sonido (cortes tipo «jump cut»)
async function removeSilences(kind, c, lane) {
  const m = state.media[c.mediaId]; if (!m || !m.hasAudio) { toast('Este clip no tiene sonido.'); return; }
  showJob('Buscando silencios…');
  let sil;
  try { sil = await caplis.silences({ file: m.path, from: c.in, to: c.out, noise: -35, min: 0.5 }); }
  catch (e) { hideJob(); toast(cleanErr(e), { err: true }); return; }
  hideJob();
  const pad = 0.12; // margen para no comerse el principio y el final de las palabras
  const keep = []; let cur = c.in;
  for (const s of sil) {
    const a = s.s <= c.in + 0.02 ? c.in : s.s + pad, b = s.e >= c.out - 0.02 ? c.out : s.e - pad; // sin margen en los extremos del clip
    if (b - a < 0.25) continue; if (a > cur + 0.05) keep.push([cur, a]); cur = Math.max(cur, b);
  }
  if (c.out > cur + 0.05) keep.push([cur, c.out]);
  for (let k = keep.length - 1; k >= 0; k--) if (keep[k][1] - keep[k][0] < 0.2 && keep.length > 1) keep.splice(k, 1); // restos sueltos
  const removed = (c.out - c.in) - keep.reduce((t, [a, b]) => t + b - a, 0);
  if (!sil.length || removed < 0.3 || !keep.length) { toast('No hay silencios largos que quitar en este clip.'); return; }
  if (kind === 'video') {
    // cada hueco se quita «en cadena»: subtítulos, textos y voces de después se adelantan con el vídeo
    const S = videoStart(c.id), sp = c.speed || 1, cin = c.in, gaps = [];
    let prev = c.in; for (const [a, b] of keep) { if (a > prev + 0.01) gaps.push([prev, a]); prev = b; }
    if (c.out > prev + 0.01) gaps.push([prev, c.out]);
    for (const [x, y] of gaps.reverse()) rippleCut(S + (x - cin) / sp, S + (y - cin) / sp);
  } else {
    const L = state.audioLanes[lane]; const i = L.indexOf(c); let t = c.start;
    const parts = keep.map(([a, b], k) => { const p = { ...structuredClone(c), id: k ? uid() : c.id, in: a, out: b, start: t, fadeIn: k ? 0 : c.fadeIn, fadeOut: k === keep.length - 1 ? c.fadeOut : 0 }; t += b - a; return p; });
    L.splice(i, 1, ...parts);
  }
  if (kind === 'video') fitMusicToVideo();
  renderAll(); snapshot();
  toast(`Quitados ${removed.toFixed(1).replace('.', ',')} s de silencio en ${keep.length - 1 || 1} cortes. Ctrl+Z para deshacer.`);
}
// Corte en cadena de un tramo [t0, t1] de la línea de tiempo: sale del vídeo y de las voces/efectos, y todo lo
// que viene después (audios, subtítulos, textos, efectos) se adelanta. La música sigue de corrido.
function rippleCut(t0, t1) {
  const d = t1 - t0; if (!(d > 0.05)) return 0;
  const parts = [];
  for (const it of videoLayout().items) {
    const c = it.c, sp = c.speed || 1, s = it.start, e = it.start + it.d;
    if (e <= t0 + 1e-3 || s >= t1 - 1e-3) { parts.push(c); continue; }
    const a = c.in + Math.max(0, t0 - s) * sp, b = c.in + Math.min(it.d, t1 - s) * sp;
    if (a - c.in > 0.04) parts.push({ ...c, out: a });
    if (c.out - b > 0.04) parts.push({ ...structuredClone(c), id: a - c.in > 0.04 ? uid() : c.id, in: b, transition: a - c.in > 0.04 ? null : c.transition });
  }
  state.video = parts;
  const shift = (t) => (t >= t1 ? t - d : t > t0 ? t0 : t);
  const linked = new Set((state.texts || []).map((t) => t.audioId).filter(Boolean));
  state.audioLanes = state.audioLanes.map((lane) => {
    const out = [];
    for (const c of lane) {
      const sp = c.speed || 1, s = c.start, e = c.start + (c.out - c.in) / sp;
      if (linked.has(c.id)) { out.push(c); continue; } // sonido de un vídeo encima: lo recoloca syncPipAudio
      if (roleOf(c) === 'music') { out.push(s >= t1 ? { ...c, start: s - d } : s > t0 ? { ...c, start: t0 } : c); continue; }
      if (e <= t0 + 1e-3) { out.push(c); continue; }
      if (s >= t1 - 1e-3) { out.push({ ...c, start: s - d }); continue; }
      const a = c.in + Math.max(0, t0 - s) * sp, b = Math.min(c.out, c.in + (t1 - s) * sp);
      const before = t0 - s > 0.04, after = e - t1 > 0.04;
      if (before) out.push({ ...c, out: a, fadeOut: 0 });
      if (after) out.push({ ...structuredClone(c), id: before ? uid() : c.id, in: b, start: t0, fadeIn: 0 });
    }
    return out;
  });
  if (state.captions && state.captions.items) {
    state.captions.items = state.captions.items.filter((c) => !(c.start >= t0 - 0.02 && c.end <= t1 + 0.02)).map((c) => ({ ...c, start: shift(c.start), end: shift(c.end), words: c.words && c.words.map((w) => ({ ...w, s: shift(w.s), e: shift(w.e) })) })).filter((c) => c.end - c.start > 0.05);
  }
  for (const t of state.texts || []) { if (t.clip) continue; /* los pegados a un plano ya lo siguen (followClips) */ if (t.img && t.start > t0 && t.start < t1) t.in = (t.in || 0) + (t1 - t.start); /* vídeo encima: se salta lo cortado */ const len = t.end - t.start; t.start = shift(t.start); t.end = Math.max(t.start + Math.min(len, 0.5), shift(t.end)); }
  for (const f of state.fx || []) f.start = shift(f.start);
  if (state.beats) state.beats = null;
  fitMusicToVideo();
  return d;
}
function cutCaptionLine(i) {
  const c = state.captions && state.captions.items[i]; if (!c) return;
  const caps = state.captions.items, prev = caps[i - 1], next = caps[i + 1];
  // se corta un poco antes y después para no dejar media palabra, sin pisar la frase vecina
  const t0 = Math.max(prev ? prev.end : 0, c.start - 0.08), t1 = Math.min(next ? next.start : Infinity, c.end + 0.12);
  const d = rippleCut(t0, t1); if (!d) return;
  seek(Math.max(0, t0 - 0.5)); renderAll(); renderSubList(); setPlayhead(); snapshot();
  toast(`Frase quitada del vídeo (${d.toFixed(1).replace('.', ',')} s). Ctrl+Z para deshacer.`);
}
// Q / W: quitar del clip bajo el cursor todo lo de antes (Q) o lo de después (W), sin dejar hueco
function trimToCursor(side) {
  const it = videoLayout().items.find((x) => playT > x.start + 0.05 && playT < x.start + x.d - 0.05);
  if (!it) { toast('Pon el cursor dentro de un clip de vídeo.'); return; }
  const c = it.c, cs = c.speed || 1, off = (playT - it.start) * cs;
  const idx = state.video.indexOf(c), next = state.video[idx + 1];
  const plain = !it.td && !(next && next.transition && next.transition.type);
  if (plain) { const t = playT; if (side === 'start') { rippleCut(it.start, t); seek(it.start); } else rippleCut(t, it.start + it.d); } // lo de después se adelanta
  else if (side === 'start') { c.in += off; seek(it.start); } else c.out = c.in + off;
  state.sel = { kind: 'video', id: c.id };
  renderAll(); snapshot();
}
// Si el vídeo se ha acortado, la música de fondo que sobresale termina con él (con un fundido)
function fitMusicToVideo(prevEnd) {
  const end = videoDur(); if (!(end > 0)) return;
  for (const lane of state.audioLanes) for (const c of lane) {
    if (roleOf(c) !== 'music') continue;
    const sp = c.speed || 1, len = (c.out - c.in) / sp;
    // el vídeo se ha alargado (pantalla final, imagen quieta): la música que acababa con él sigue hasta el nuevo final si da
    const md = (state.media[c.mediaId] || {}).duration;
    if (prevEnd != null && end > prevEnd + 0.05 && Math.abs(c.start + len - prevEnd) < 0.3 && md > c.out + 0.05) { c.out = Math.min(md, c.in + (end - c.start) * sp); continue; }
    if (c.start + len > end + 0.05 && c.start < end - 0.5) { c.out = c.in + (end - c.start) * sp; c.fadeOut = Math.max(c.fadeOut || 0, Math.min(1.5, (end - c.start) / 3)); }
  }
}
// Repetir una música corta (bucle) hasta el final del vídeo; la última copia termina con un fundido
function loopMusic(c, lane) {
  const L = state.audioLanes.find((l) => l.includes(c)) || state.audioLanes[lane || 0]; if (!L) return;
  const end = videoDur(), len = (c.out - c.in) / (c.speed || 1); if (len < 0.5) return;
  let t = c.start + len, n = 0;
  c.fadeOut = 0;
  while (t < end - 0.05 && n < 200) {
    const k = { ...c, id: uid(), start: t, fadeIn: 0, fadeOut: 0 };
    if (t + len > end) { k.out = k.in + (end - t) * (c.speed || 1); k.fadeOut = Math.min(1.5, (end - t) / 2); }
    L.push(k); t += len; n++;
  }
  L.sort((a, b) => a.start - b.start);
  const B = state.beats || [];
  if (B.length > 2) { const per = (B[B.length - 1] - B[0]) / (B.length - 1); for (let x = B[B.length - 1] + per; x < end; x += per) B.push(+x.toFixed(3)); }
  renderAll(); snapshot();
  toast(n ? `Música repetida ${n} ${n === 1 ? 'vez' : 'veces'} hasta el final.` : 'La música ya llega hasta el final.');
}
// ---------- Montaje al ritmo ----------
// Detecta los golpes de una música y mueve el final de cada plano al golpe más cercano (fotos: cualquier duración;
// vídeos: sin pasarse de lo que dura el archivo). Los golpes quedan marcados y el imán los usa.
async function cutsToBeat(music) {
  const m = state.media[music.mediaId]; if (!m) return;
  const sp = music.speed || 1;
  let r;
  try { showJob('Escuchando el ritmo de la música…', false); r = await caplis.beats(m.path, music.in, music.out - music.in); }
  catch (e) { hideJob(); toast('No se pudo analizar la música: ' + cleanErr(e), { err: true }); return; }
  hideJob();
  if (!r || !r.beats.length || r.confidence < 5) { toast('Esta música no tiene un ritmo marcado: prueba con otra más rítmica.', { err: true }); return; }
  const beats = r.beats.map((b) => +(music.start + b / sp).toFixed(3)).filter((b) => b >= 0);
  state.beats = beats;
  // con tempos rápidos, cada plano dura al menos 2 golpes
  const minDur = Math.max(0.6, (r.period / sp) * (r.bpm > 120 ? 2 : 1) * 0.9);
  let moved = 0;
  for (let i = 0; i < state.video.length; i++) {
    const it = videoLayout().items[i]; const c = it.c; const md = state.media[c.mediaId] || {};
    const end = it.start + it.d, cs = c.speed || 1;
    const maxEnd = md.kind === 'image' ? Infinity : it.start + (md.duration - c.in) / cs;
    let best = null;
    for (const b of beats) { if (b < it.start + minDur || b > maxEnd + 1e-3) continue; if (best == null || Math.abs(b - end) < Math.abs(best - end)) best = b; }
    if (best == null || Math.abs(best - end) < 0.01) continue;
    c.out = c.in + (best - it.start) * cs; moved++;
  }
  const musicOut0 = music.out; fitMusicToVideo(); const musicCut = Math.abs(music.out - musicOut0) > 0.05;
  renderAll(); snapshot();
  toast(`Ritmo: ${Math.round(r.bpm)} golpes por minuto. ${moved ? `${moved === 1 ? 'Un clip ha cambiado de duración' : moved + ' clips han cambiado de duración'} para que el cambio caiga justo en un golpe` : 'Tus clips ya cambiaban justo en un golpe: no hacía falta moverlos'}. Los golpes son las rayitas de la línea de tiempo.${musicCut ? ` La música se ha ajustado al nuevo final (${fmtLen(videoDur())}) con fundido.` : ''}`, { ms: 10000 });
}
// Cámara lenta de un trozo: corta ~1 s del clip desde el cursor y lo pone a la mitad de velocidad (lo de detrás se mueve).
function slowHere(c, tAt, secs = 1) {
  const S = videoStart(c.id), sp = c.speed || 1, idx = state.video.indexOf(c); if (idx < 0) return;
  if (sp <= 0.3) { toast('Este clip ya va a cámara lenta (' + sp + '×).'); return; }
  let a = c.in + Math.max(0, tAt - S) * sp; const b = Math.min(c.out, a + secs * sp);
  if (a - c.in < 0.1) a = c.in;
  if (b - a < 0.2) { toast('Pon el cursor un poco antes del final del clip.'); return; }
  const parts = [];
  if (a > c.in) parts.push({ ...c, out: a });
  const mid = { ...structuredClone(c), id: a > c.in ? uid() : c.id, in: a, out: b, transition: a > c.in ? null : c.transition };
  parts.push(mid);
  if (c.out - b > 0.05) parts.push({ ...structuredClone(c), id: uid(), in: b, transition: null });
  state.video.splice(idx, 1, ...parts);
  lastSpans = SH ? SH.clipSpans(state.video) : {}; // el corte no mueve nada; solo el cambio de velocidad
  speedRipple(mid, () => { mid.speed = Math.max(0.25, sp * 0.5); });
  select('video', mid.id); renderAll(); setPlayhead(); snapshot();
  toast('Cámara lenta: ese trozo va a mitad de velocidad. Cambia la velocidad en el panel del clip o Ctrl+Z para quitarla.');
}
function setClipSpeed(c, v) { speedRipple(c, () => { c.speed = v; }); renderAll(); snapshot(); }
// Cambiar la velocidad cambia lo que dura el clip: lo de detrás (voces, subtítulos, textos) se mueve con él.
function speedRipple(c, change) {
  const isV = state.video.includes(c); const S = isV ? videoStart(c.id) : 0, d0 = isV ? clipDur(c) : 0;
  change();
  if (isV) { const d1 = clipDur(c); if (Math.abs(d1 - d0) > 0.01) shiftOverlays(S + d0 - 0.001, d1 - d0); }
}
function clipContextMenu(e, clip, kind, lane) {
  e.preventDefault(); e.stopPropagation();
  if (kind === 'video' || kind === 'audio') select(kind, clip.id, lane); else { state.sel = { kind, id: clip.id }; renderTracks(); }
  const tAt = (e.clientX - $('#tracks').getBoundingClientRect().left) / PPS;
  const splitHere = () => { seek(tAt); splitAtPlayhead(); };
  const m = state.media[clip.mediaId] || {};
  const items = [];
  if (kind === 'video' || kind === 'audio') items.push({ label: 'Dividir aquí', kbd: 'S', action: splitHere });
  items.push({ label: 'Duplicar', kbd: 'Ctrl+D', action: duplicateSelected });
  items.push({ label: 'Copiar', kbd: 'Ctrl+C', action: copySelected });
  if (clipBoard) items.push({ label: 'Pegar en el cursor', kbd: 'Ctrl+V', action: pasteClip });
  if (kind === 'video' && state.video.length > 1) { const vi = state.video.indexOf(clip);
    items.push({ label: '← Mover antes (cambia con el de la izquierda)', disabled: vi === 0, action: () => moveClipBy(clip, -1), title: 'Lo cambia de sitio con el clip de su izquierda (también puedes arrastrarlo)' });
    items.push({ label: 'Mover después → (cambia con el de la derecha)', disabled: vi === state.video.length - 1, action: () => moveClipBy(clip, 1), title: 'Lo cambia de sitio con el clip de su derecha' }); }
  if (kind === 'video') {
    items.push('-'); // grupos: tiempo · sonido · imagen y automático
    if (!state.carousel && state.video.indexOf(clip) > 0) items.push({ label: 'Transición', title: 'Cómo entra este clip después del anterior', row: [['', 'Corte'], ['fade', 'Fundido'], ['smoothleft', 'Empuje'], ['fadeblack', 'A negro']].map(([v, l]) => ({ label: l, on: ((clip.transition && clip.transition.type !== 'none' && clip.transition.type) || '') === v || (v === 'fade' && clip.transition && clip.transition.type === 'crossfade'), action: () => setTransition(clip, v) })) });
    items.push({ label: 'Velocidad', row: [0.5, 1, 1.5, 2, 3].map((v) => ({ label: String(v).replace('.', ',') + '×', on: (clip.speed || 1) === v, action: () => setClipSpeed(clip, v) })) });
    if (m.kind === 'video') items.push({ label: 'Cámara lenta aquí (1 s)', action: () => slowHere(clip, tAt), title: 'Ralentiza a la mitad el segundo que empieza en el cursor' });
    if (m.kind === 'video') items.push({ label: 'Congelar imagen aquí (2 s)', action: () => { seek(tAt); freezeFrame(); } });
    items.push('-'); // grupos: tiempo · sonido · imagen y automático
    if (m.hasAudio) items.push({ label: 'Separar audio', action: () => detachAudio(clip), disabled: !!clip.muted, title: clip.muted ? 'El clip ya está en silencio' : 'Pasa el sonido a una pista de audio' });
    if (m.hasAudio) items.push({ label: 'Quitar silencios (cortes automáticos)', action: () => removeSilences('video', clip) });
    items.push('-'); // grupos: tiempo · sonido · imagen y automático
    items.push({ label: 'Arreglar luz y color', action: () => autoLightClips(sameSource(clip)), title: 'Lo corrige solo si está oscuro, quemado o apagado' });
    items.push({ label: 'Girar ↻' + (clip.rotate ? ` (ahora ${clip.rotate}°)` : ''), title: 'Gira el clip 90° (para vídeos grabados de lado)', action: () => { clip.rotate = ((clip.rotate || 0) + 90) % 360 || undefined; renderAll(); setPlayhead(); snapshot(); toast(clip.rotate ? `Girado ${clip.rotate}°. Si queda al revés, gíralo otra vez.` : 'Vuelve a estar como se grabó.'); } });
    if (m.kind === 'video' && (clip.out - clip.in) / (clip.speed || 1) > 45) items.push({ label: 'Resumen automático (lo mejor, 30 s)', action: () => highlightClip(clip, 30), title: 'Se queda con los momentos de más energía (risas, gritos, acción) y quita el resto' });
    if (m.kind === 'video' && clip.out - clip.in > 3) items.push({ label: 'Cortar en cada cambio de escena', action: () => splitScenes(clip) });
    if (m.kind === 'video' && state.video.length > 1) items.push({ label: 'Poner encima, en pequeño (tu cámara)', action: () => clipToOverlay(clip), title: 'Saca este clip de la pista y lo pone en un recuadro sobre el resto del vídeo' });
    items.push({ label: 'Guardar esta imagen (miniatura)', action: () => { seek(tAt); exportFrameAtCursor(); }, title: 'Guarda como PNG el fotograma que hay aquí, con textos y look, para usarlo de miniatura' });
    items.push({ label: 'Color, luz y movimiento…', action: () => { openTab('fx'); renderFxPanel(); } });
  } else if (kind === 'audio') {
    const role = roleOf(clip);
    items.push({ label: 'Tipo', row: [['voice', 'Voz'], ['music', 'Música'], ['sfx', 'Efecto']].map(([v, l]) => ({ label: l, on: role === v, action: () => { clip.role = v; if (v === 'music' && clip.ducking == null) clip.ducking = true; renderTracks(); renderInspector(); snapshot(); } })) });
    items.push({ label: 'Quitar silencios (cortes automáticos)', action: () => removeSilences('audio', clip, lane) });
    if (role === 'voice') items.push({ label: 'Mejorar voz (quitar ruido)…', action: () => openTab('enhance') });
    if (role === 'music') items.push({ label: 'Cortes al ritmo de esta música', action: () => cutsToBeat(clip) });
  }
  items.push('-', { label: 'Eliminar', kbd: 'Supr', danger: true, action: deleteSelected });
  ctxMenu(e.clientX, e.clientY, items);
}

// ---------- Grabar voz (micrófono) ----------
const REC = { stream: null, rec: null, chunks: [], start: 0, t0: 0, timer: null, counting: false };
async function toggleRecording() {
  if (REC.counting) return;
  if (REC.rec) { REC.rec.stop(); return; }
  try { REC.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }); }
  catch (e) { toast('No puedo usar el micrófono: revisa que esté conectado y que Windows deje usarlo (Configuración → Privacidad → Micrófono).', { err: true }); return; }
  pause(); REC.start = playT;
  REC.counting = true; const cd = $('#recCount'); cd.classList.remove('hidden');
  for (const n of [3, 2, 1]) { cd.textContent = n; cd.classList.remove('pulse'); void cd.offsetWidth; cd.classList.add('pulse'); await new Promise((r) => setTimeout(r, 800)); }
  cd.classList.add('hidden'); REC.counting = false;
  const mime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : '';
  REC.chunks = []; REC.rec = new MediaRecorder(REC.stream, mime ? { mimeType: mime, audioBitsPerSecond: 160000 } : {});
  REC.rec.ondataavailable = (e) => { if (e.data.size) REC.chunks.push(e.data); };
  REC.rec.onstop = finishRecording;
  REC.wasMuted = previewMuted; setPreviewMute(true);
  REC.rec.start(250); REC.t0 = performance.now();
  if (state.video.length || state.audioLanes.flat().length) play();
  $('#recBtn').classList.add('recording'); $('#recBtn span').textContent = 'Parar grabación';
  $('#recLive').classList.remove('hidden');
  REC.timer = setInterval(() => { $('#recTime').textContent = fmtShort((performance.now() - REC.t0) / 1000); }, 250);
}
async function finishRecording() {
  clearInterval(REC.timer); pause(); setPreviewMute(!!REC.wasMuted);
  $('#recBtn').classList.remove('recording'); $('#recBtn span').textContent = 'Grabar mi voz desde el cursor'; $('#recLive').classList.add('hidden');
  REC.stream.getTracks().forEach((t) => t.stop());
  const blob = new Blob(REC.chunks, { type: REC.rec.mimeType || 'audio/webm' }); REC.rec = null; REC.stream = null;
  if (blob.size < 2000) { toast('La grabación está vacía.'); return; }
  try {
    const f = await caplis.saveRecording(await blob.arrayBuffer(), 'webm');
    const info = await importMedia(f); info.isVoice = true; state.media[info.path] = info;
    const lane = freeLaneAt(REC.start, info.duration);
    const c = { id: uid(), mediaId: info.path, in: 0, out: info.duration, start: REC.start, volume: 1, fadeIn: 0.02, fadeOut: 0.05, role: 'voice' };
    state.audioLanes[lane].push(c); renderMedia(); renderAll(); snapshot(); select('audio', c.id, lane);
    toast(`Voz grabada (${fmtLen(info.duration)}) en «Audio ${lane + 1}». Clic derecho → «Quitar silencios» o pestaña «Sin ruido» para limpiarla.`);
  } catch (e) { toast('No se pudo guardar la grabación: ' + cleanErr(e), { err: true }); }
}

// ---------- Mejorar voz ----------
async function initEnhancePanel() {
  const av = await caplis.enhanceAvailable();
  const sel = $('#enhMode'); sel.innerHTML = '';
  const add = (v, t, on = true) => { if (!on) return; const o = document.createElement('option'); o.value = v; o.textContent = t; sel.append(o); };
  add('auto', 'Automático');
  add('ia-local', 'IA local · DeepFilterNet', av.iaLocal);
  add('local', 'Filtros locales (rápido)');
  add('voz-ia', 'Voz IA · narración generada');
  $('#enhNote').textContent = 'Baja: limpieza suave, conserva el ambiente. Media: equilibrio recomendado. Alta: elimina más ruido (puede sonar más procesado).';
  $$('#enhLevel button').forEach((b) => b.onclick = () => { $$('#enhLevel button').forEach((x) => x.classList.remove('on')); b.classList.add('on'); });
}
function updateEnhanceTarget() {
  const c = selectedClip(); const btn = $('#btnEnhance'); const t = $('#enhTarget');
  const ok = c && (state.sel.kind === 'audio' || (state.media[c.mediaId] && state.media[c.mediaId].hasAudio));
  btn.disabled = !ok; t.classList.toggle('ok', !!ok);
  if (!c) { // sin elegir: proponer la voz más a mano (una pista de voz o el clip de vídeo del cursor, si tiene sonido)
    const voz = state.audioLanes.map((l, i) => l.map((x) => ({ x, i }))).flat().find(({ x }) => roleOf(x) === 'voice'), h = clipAt(playT);
    const cand = voz ? { kind: 'audio', id: voz.x.id, lane: voz.i } : h && (state.media[h.c.mediaId] || {}).hasAudio ? { kind: 'video', id: h.c.id } : null;
    t.innerHTML = 'Selecciona un clip con voz en la línea de tiempo' + (cand ? '. <a id="enhPick">Usar ' + (cand.kind === 'audio' ? 'tu pista de voz' : 'el clip del cursor') + '</a>' : '');
    const a = $('#enhPick'); if (a) a.onclick = () => select(cand.kind, cand.id, cand.lane);
    return;
  }
  const m = state.media[c.mediaId];
  t.textContent = ok ? m.name : `«${m.name}» no tiene audio`;
}
async function runEnhance() {
  const c = selectedClip(); if (!c) return;
  const m = state.media[c.mediaId];
  const mode = $('#enhMode').value, level = $$('#enhLevel button').find((b) => b.classList.contains('on')).dataset.v, loudness = +$('#enhLoud').value;
  try {
    showJob('Mejorando voz…', false);
    const res = await caplis.enhance({ file: c.originalMediaId || m.path, mode, level, loudness });
    const info = await importMedia(res.path); info.isVoice = true; state.media[info.path] = info;
    c.originalMediaId = c.originalMediaId || m.path;
    if (state.sel.kind === 'audio') { c.mediaId = info.path; c.in = 0; c.out = info.duration; c.role = c.role || 'voice'; }
    // vídeo: el audio limpio es el archivo entero, con los mismos tiempos → vale para todos los trozos de ese vídeo
    // (tras «Quitar silencios» o Dividir, antes solo se limpiaba el trozo elegido)
    const pieces = state.sel.kind === 'audio' ? [c] : state.video.filter((x) => (x.originalMediaId || x.mediaId) === c.originalMediaId || x === c);
    if (state.sel.kind !== 'audio') pieces.forEach((x) => { x.originalMediaId = x.originalMediaId || x.mediaId; x.audioOverride = info.path; x.enhanced = level; });
    c.enhanced = level;
    hideJob(); renderAll(); snapshot();
    toast('Voz mejorada (' + ({ suave: 'baja', medio: 'media', fuerte: 'alta' }[level]) + ')' + (pieces.length > 1 ? ` en los ${pieces.length} trozos de este vídeo` : '') + '. Pulsa ▶ para escucharla.', { link: res.path });
  } catch (e) { hideJob(); toast('No se pudo limpiar el audio: ' + cleanErr(e), { err: true }); }
}

// ---------- Narración (TTS) ----------
async function initTtsPanel() {
  const engines = await caplis.ttsEngines();
  const es = $('#ttsEngine'); es.innerHTML = '';
  engines.forEach((e) => { const o = document.createElement('option'); o.value = e.id; o.textContent = e.name; es.append(o); });
  es.onchange = () => { syncTtsOpts(); loadVoices(); };
  aiGate('tts', 'edgeTts', 'Opcional: voces neuronales mucho más naturales (gratis, necesitan internet al generar). Mientras tanto puedes usar las voces de Windows.');
  syncTtsOpts();
  if (engines.length) await loadVoices();
  $('#ttsText').addEventListener('input', (e) => $('#ttsCount').textContent = e.target.value.length);
  $('#ttsSpeed').addEventListener('input', (e) => $('#ttsSpeedLbl').textContent = (+e.target.value).toFixed(2).replace('.', ',') + '×');
}
function syncTtsOpts() {
  const isVs = $('#ttsEngine').value === 'voicestudio';
  $('#ttsVsOpts').classList.toggle('hidden', !isVs);
  $('#ttsNote').textContent = isVs
    ? 'Tu voz clonada, 100 % local. Cada frase se genera varias veces y Whisper elige la toma que mejor dice el texto. Con 3 tomas tarda ~45 s por frase en tu PC (la primera vez, + ~1 min de arranque del motor).'
    : '';
}
async function loadVoices() {
  const vs = $('#ttsVoice'); vs.innerHTML = '<option>Cargando…</option>';
  try {
    const voices = await caplis.ttsVoices($('#ttsEngine').value);
    vs.innerHTML = '';
    const pref = voices.filter((v) => /es|spanish|español/i.test(v.lang + v.name));
    const rest = voices.filter((v) => !pref.includes(v));
    [...pref, ...rest].forEach((v) => { const o = document.createElement('option'); o.value = v.id; o.textContent = `${v.name}${v.lang ? ' · ' + v.lang : ''}`; vs.append(o); });
    if (!voices.length) vs.innerHTML = '<option value="">(sin voces)</option>';
  } catch (e) { vs.innerHTML = '<option value="">error</option>'; toast('No se pudieron cargar las voces: ' + cleanErr(e), { err: true }); }
}
async function runTts() {
  const text = $('#ttsText').value.trim(); if (!text) { toast('Escribe el texto a narrar.', { err: true }); return; }
  const engine = $('#ttsEngine').value, voice = $('#ttsVoice').value, speed = +$('#ttsSpeed').value;
  try {
    const isVs = engine === 'voicestudio';
    showJob('Generando narración…', isVs); // solo la voz clonada tarda lo bastante para cancelarla (las otras, segundos)
    const stopIfCancelled = () => { if (jobCancelled) throw new Error('Cancelado'); };
    let p = await caplis.ttsSpeak({ engine, voice, text, speed,
      takes: isVs ? +$('#ttsTakes').value : 1 }); stopIfCancelled();
    // voz generada por IA -> modo "Voz IA" (quita chasquidos/siseo del generador, aspereza solo en picos)
    if ($('#ttsEnhance').checked) { const r = await caplis.enhance({ file: p, mode: isVs ? 'voz-ia' : 'local', level: 'suave', loudness: -16 }); p = r.path; stopIfCancelled(); }
    const info = await importMedia(p); info.isVoice = true; state.media[info.path] = info;
    const start = snapTime(playT); const lane = freeLaneAt(start, info.duration);
    state.audioLanes[lane].push({ id: uid(), mediaId: info.path, in: 0, out: info.duration, start, volume: 1, fadeIn: 0, fadeOut: 0, role: 'voice' });
    hideJob(); renderAll(); snapshot();
    const over = start + info.duration - videoDur();
    if (over > 0.3 && state.video.length) toast(`Narración añadida. Dura más que el vídeo: sobran ${over.toFixed(1).replace('.', ',')} s de voz al final.`, { action: { label: 'Alargar el vídeo hasta que acabe la voz', fn: () => holdLastFrame(over + 0.3) }, ms: 14000 });
    else {
      // el sonido original del vídeo puede tapar la voz: se ofrece bajarlo de un clic
      const loud = state.video.filter((c) => (state.media[c.mediaId] || {}).hasAudio && !c.muted && (c.volume ?? 1) > 0.35);
      if (loud.length) toast('Narración añadida en el cursor. Si el sonido del vídeo tapa la voz, bájalo.', { action: { label: 'Bajar el sonido del vídeo al 30 %', fn: () => { const still = loud.filter((c) => state.video.includes(c)); if (!still.length) return; still.forEach((c) => { c.volume = 0.3; }); renderAll(); setPlayhead(); snapshot(); toast('Sonido del vídeo al 30 %. Ctrl+Z para deshacer.'); } }, ms: 12000 });
      else toast('Narración añadida en el cursor.', { link: p });
    }
  } catch (e) { hideJob(); if (/Cancelado/.test(String((e && e.message) || e))) toast('Narración cancelada.'); else toast('No se pudo crear la voz: ' + cleanErr(e), { err: true }); }
}

// ---------- Narrar yo: leer el guion tramo a tramo (como GrabarMiVoz) ----------
const NY = { i: 0, plan: null, ctx: null, stream: null, node: null, rec: false, chunks: [], t0: 0, level: 0, audio: null, watchEnd: null, results: null };
const fileUrl = (p) => 'file:///' + encodeURI(String(p).replace(/\\/g, '/')).replace(/#/g, '%23') + '?t=' + Date.now();

function nyBuildPlan() {
  if (state.narrationPlan && state.narrationPlan.length) return state.narrationPlan;
  const caps = state.captions && state.captions.items;
  if (caps && caps.length) return caps.map((c) => ({ id: uid(), start: c.start, end: c.end, text: c.text, emo: 'Narración', como: 'Natural, como si se lo contaras a un amigo.' }));
  if (state.script) {
    const parts = state.script.replace(/\s+/g, ' ').match(/[^.!?…]+[.!?…]+|[^.!?…]+$/g) || [];
    let t = 0; // sin tiempos: se colocan seguidos (~2,6 palabras/s)
    return parts.map((s) => { const d = Math.max(1.2, s.trim().split(' ').length / 2.6); const o = { id: uid(), start: +t.toFixed(2), end: +(t + d).toFixed(2), text: s.trim(), emo: 'Narración', como: 'Natural, como si se lo contaras a un amigo.' }; t += d + 0.3; return o; });
  }
  return null;
}
function nyUpdateInfo() {
  const plan = state.narrationPlan;
  const n = plan ? plan.length : 0, done = plan ? plan.filter((p) => p.take).length : 0;
  $$('.narr-yo-box').forEach((el) => el.classList.toggle('hidden', SOLO && !n));
  $$('.narrYoInfo').forEach((el) => el.textContent = n
    ? `${n} tramos con guion y emoción · ${done} grabados. Lees cada uno con la entonación indicada; al terminar se limpia y se coloca solo.`
    : 'Necesita guion o subtítulos con tiempos en el proyecto (genera subtítulos o pega un guion).');
}

async function openNarrYo() {
  const plan = nyBuildPlan();
  if (!plan) { toast('Este proyecto no tiene guion ni subtítulos: no sé qué hay que leer.', { err: true }); return; }
  if (!state.name) { toast('Guarda el proyecto con un nombre antes de grabar.', { err: true }); return; }
  state.narrationPlan = plan; NY.plan = plan;
  NY.i = Math.max(0, plan.findIndex((p) => !p.take)); if (NY.i < 0) NY.i = 0;
  $('#narrYo').classList.remove('hidden'); $('#nyRec').classList.remove('hidden'); $('#nyResults').classList.add('hidden');
  nyShow();
  try { await nyMic(); nyAviso('Micrófono listo. Lee el texto con la emoción indicada: ESPACIO para grabar y parar.'); }
  catch (e) { nyAviso('No se pudo abrir el micrófono: ' + e.message, 'err'); }
}
async function nyMic() {
  if (NY.ctx) return;
  NY.stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
  NY.ctx = new AudioContext({ sampleRate: 48000 });
  const src = NY.ctx.createMediaStreamSource(NY.stream);
  NY.node = NY.ctx.createScriptProcessor(4096, 1, 1);
  NY.node.onaudioprocess = (e) => {
    const d = e.inputBuffer.getChannelData(0);
    let pk = 0; for (let k = 0; k < d.length; k++) { const a = Math.abs(d[k]); if (a > pk) pk = a; }
    NY.level = Math.max(pk, NY.level * 0.85);
    if (NY.rec) NY.chunks.push(new Float32Array(d));
  };
  const mute = NY.ctx.createGain(); mute.gain.value = 0;
  src.connect(NY.node); NY.node.connect(mute); mute.connect(NY.ctx.destination);
  const tick = () => {
    if (!NY.ctx) return;
    const db = 20 * Math.log10(NY.level + 1e-6); // -60..0 dB -> 0..100 %
    $('#nyMeterBar').style.width = Math.max(0, Math.min(100, (db + 60) / 60 * 100)) + '%';
    if (NY.rec) $('#nyEstado').textContent = `● GRABANDO  ${((performance.now() - NY.t0) / 1000).toFixed(1).replace('.', ',')} s`;
    requestAnimationFrame(tick);
  };
  tick();
}
function nyCloseMic() {
  try { NY.node && NY.node.disconnect(); } catch {}
  try { NY.stream && NY.stream.getTracks().forEach((t) => t.stop()); } catch {}
  try { NY.ctx && NY.ctx.close(); } catch {}
  NY.ctx = NY.stream = NY.node = null; NY.rec = false;
}
function nyAviso(msg, kind = '') { const a = $('#nyAviso'); a.textContent = msg || ''; a.className = 'ny-aviso ' + kind; }

function nyShow() {
  const plan = NY.plan, p = plan[NY.i];
  const done = plan.filter((x) => x.take).length;
  $('#nyProg').textContent = `Tramo ${NY.i + 1} de ${plan.length}   ·   ${done} grabados`;
  $('#nyEmo').textContent = p.emo || 'Narración';
  $('#nyComo').textContent = p.como || '';
  $('#nyTexto').textContent = p.text;
  const slot = (p.end ?? 0) - (p.start ?? 0);
  let tl = `En el vídeo: <b>${fmtShort(p.start || 0)} – ${fmtShort(p.end || 0)}</b> · hueco de <b>${slot.toFixed(1).replace('.', ',')} s</b>`;
  if (p.takeDur) tl += ` · tu toma: <b class="${p.takeDur > slot + 0.6 ? 'warn' : ''}">${p.takeDur.toFixed(1).replace('.', ',')} s</b>${p.takeDur > slot + 0.6 ? ' (larga: intenta leer un poco más rápido)' : ''}`;
  $('#nyTiempo').innerHTML = tl;
  const st = $('#nyEstado');
  st.className = 'ny-estado ' + (p.take ? 'ok' : '');
  st.textContent = p.take ? '✔ GRABADO (puedes repetirlo)' : 'PENDIENTE';
  $('#nyPlay').disabled = !p.take;
  // vista previa: fotograma del inicio del tramo (sin reproducir)
  const hit = clipAt(p.start || 0), m = hit && state.media[hit.c.mediaId];
  if (m && m.url && NY.watchEnd == null) {
    const v = $('#nyVideo');
    const seek = () => { try { v.currentTime = hit.local + 0.05; } catch {} };
    if (v.dataset.src !== m.url) { v.src = m.url; v.dataset.src = m.url; v.onloadedmetadata = () => { v.onloadedmetadata = null; seek(); }; } else seek();
  }
  // lista lateral
  const list = $('#nyList'); list.innerHTML = '';
  plan.forEach((x, k) => {
    const b = document.createElement('button');
    b.className = (x.take ? 'done ' : '') + (x.issues && x.issues.length ? 'bad ' : '') + (k === NY.i ? 'cur' : '');
    b.innerHTML = `<span class="n">${k + 1}</span><span class="t"></span><span class="s">${x.take ? (x.issues && x.issues.length ? '⚠' : '✔') : '·'}</span>`;
    b.querySelector('.t').textContent = `${x.emo ? x.emo + ' · ' : ''}${x.text}`;
    b.onclick = () => { if (NY.rec) return; NY.i = k; nyShow(); };
    list.append(b);
    if (k === NY.i) setTimeout(() => b.scrollIntoView({ block: 'nearest' }), 0);
  });
}

function nyEncodeWav(chunks, sr) {
  const n = chunks.reduce((a, c) => a + c.length, 0);
  const buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
  const w = (o, s) => { for (let k = 0; k < s.length; k++) v.setUint8(o + k, s.charCodeAt(k)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true);
  v.setUint16(22, 1, true); v.setUint32(24, sr, true); v.setUint32(28, sr * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  w(36, 'data'); v.setUint32(40, n * 2, true);
  let o = 44; for (const c of chunks) for (let k = 0; k < c.length; k++, o += 2) v.setInt16(o, Math.max(-1, Math.min(1, c[k])) * 0x7fff, true);
  return buf;
}
async function nyToggle() {
  if (!NY.ctx) { try { await nyMic(); } catch (e) { nyAviso('No se pudo abrir el micrófono: ' + e.message, 'err'); return; } }
  nyStopAudio();
  if (!NY.rec) {
    NY.chunks = []; NY.rec = true; NY.t0 = performance.now();
    $('#nyRecBtn').textContent = '■  Parar  (espacio)'; $('#nyRecBtn').classList.add('on');
    $('#nyEstado').className = 'ny-estado rec';
    nyAviso('Lee el texto con la emoción indicada. Pulsa ESPACIO al terminar.');
    return;
  }
  NY.rec = false;
  $('#nyRecBtn').textContent = '●  Grabar  (espacio)'; $('#nyRecBtn').classList.remove('on');
  const secs = NY.chunks.reduce((a, c) => a + c.length, 0) / NY.ctx.sampleRate;
  if (secs < 0.5) { nyAviso('Toma demasiado corta: no se ha guardado.', 'err'); nyShow(); return; }
  const p = NY.plan[NY.i];
  const file = await caplis.narrSaveTake({ project: state.name, index: NY.i, data: nyEncodeWav(NY.chunks, NY.ctx.sampleRate) });
  let peak = 0; for (const c of NY.chunks) for (let k = 0; k < c.length; k++) { const a = Math.abs(c[k]); if (a > peak) peak = a; }
  Object.assign(p, { take: file, takeDur: secs, issues: null, final: null });
  snapshot();
  const slot = (p.end ?? 0) - (p.start ?? 0);
  if (peak > 0.985) nyAviso('Guardado, pero ha SATURADO: aléjate un poco del micro y repítelo si suena roto.', 'err');
  else if (peak < 0.08) nyAviso('Guardado, pero muy flojo: acércate al micro o habla un poco más alto.', 'err');
  else if (slot > 0 && secs > slot + 1.5) nyAviso(`Guardado (${secs.toFixed(1).replace('.', ',')} s). Es bastante más largo que el hueco (${slot.toFixed(1).replace('.', ',')} s): se quitarán los silencios y se acelerará un poco; si no cabe, repítelo más ágil.`, 'err');
  else nyAviso(`✔ Guardado (${secs.toFixed(1).replace('.', ',')} s). ENTER para el siguiente, P para escucharlo.`, 'ok');
  nyShow();
}
function nyStopAudio() { if (NY.audio) { NY.audio.pause(); NY.audio = null; } const v = $('#nyVideo'); v.pause(); NY.watchEnd = null; }
function nyPlay() {
  const p = NY.plan[NY.i]; if (!p.take || NY.rec) return;
  nyStopAudio(); NY.audio = new Audio(fileUrl(p.final || p.take)); NY.audio.play().catch(() => {});
}
function nyWatch() {
  if (NY.rec) return;
  const p = NY.plan[NY.i]; const hit = clipAt(p.start || 0);
  if (!hit) { nyAviso('No hay vídeo en ese momento.', 'err'); return; }
  const m = state.media[hit.c.mediaId]; if (!m || !m.url) return;
  nyStopAudio();
  const v = $('#nyVideo');
  if (v.dataset.src !== m.url) { v.src = m.url; v.dataset.src = m.url; }
  v.muted = false; v.volume = 0.6;
  const go = () => { v.currentTime = hit.local; NY.watchEnd = hit.local + ((p.end ?? p.start + 3) - (p.start || 0)) + 0.3; v.play().catch(() => {}); };
  if (v.readyState >= 1) go(); else v.onloadedmetadata = () => { v.onloadedmetadata = null; go(); };
}
function nyMove(d) { if (NY.rec) return; nyStopAudio(); NY.i = Math.max(0, Math.min(NY.plan.length - 1, NY.i + d)); nyAviso(''); nyShow(); }

async function nyFinish() {
  if (NY.rec) return;
  const plan = NY.plan; const n = plan.filter((p) => p.take).length;
  if (!n) { nyAviso('Aún no hay ningún tramo grabado.', 'err'); return; }
  const missing = plan.length - n;
  nyStopAudio();
  try {
    showJob('Procesando tu narración…', false);
    const res = await caplis.narrProcess({ project: state.name, plan: plan.map((p) => ({ start: p.start, end: p.end, text: p.text, emo: p.emo, take: p.take })) });
    // quitar la narración anterior de "Narrar yo" y colocar la nueva en su sitio
    state.audioLanes = state.audioLanes.map((lane) => lane.filter((c) => c.selfNarr == null));
    for (const r of res) {
      const info = await importMedia(r.file); info.isVoice = true; state.media[info.path] = info;
      const lane = freeLaneAt(r.start, info.duration);
      state.audioLanes[lane].push({ id: uid(), mediaId: info.path, in: 0, out: info.duration, start: r.start, volume: 1, fadeIn: 0.02, fadeOut: 0.04, role: 'voice', selfNarr: r.index });
      Object.assign(plan[r.index], { final: r.file, issues: r.issues, match: r.match, heard: r.heard, tempo: r.tempo });
    }
    hideJob(); renderAll(); snapshot();
    NY.results = res;
    nyShowResults(missing);
  } catch (e) { hideJob(); nyAviso('Error al procesar: ' + e.message, 'err'); }
}
function nyShowResults(missing = 0) {
  $('#nyRec').classList.add('hidden'); $('#nyResults').classList.remove('hidden');
  const plan = NY.plan; const bad = plan.filter((p) => p.final && p.issues && p.issues.length);
  $('#nyProg').textContent = 'Narración montada en la línea de tiempo';
  $('#nyEstado').className = 'ny-estado ' + (bad.length ? '' : 'ok');
  $('#nyEstado').textContent = bad.length ? `⚠ ${bad.length} tramo(s) a revisar` : '✔ Todo correcto';
  $('#nyResSum').textContent = `Ruido quitado, silencios recortados y volumen igualado al que usan las redes. ${missing ? missing + ' tramo(s) sin grabar. ' : ''}`
    + (bad.length ? 'Los marcados en amarillo puedes regrabarlos o rehacerlos con tu voz clonada.' : 'Whisper entiende bien todos los tramos.');
  const box = $('#nyResList'); box.innerHTML = '';
  plan.forEach((p, k) => {
    if (!p.final) return;
    const el = document.createElement('div'); el.className = 'ny-res' + (p.issues && p.issues.length ? ' bad' : '');
    el.innerHTML = `<div class="n">${k + 1}</div><div class="body"><div class="tx"></div><div class="meta"></div><div class="iss"></div></div>
      <div class="acts"><button class="ny-btn b-play">▶</button><button class="ny-btn b-rec">Regrabar</button><button class="ny-btn b-clone" title="Rehace este tramo con tu voz clonada (VoiceStudio, local)">Voz clonada</button></div>`;
    el.querySelector('.tx').textContent = p.text;
    el.querySelector('.meta').textContent = `${p.emo || ''} · ${p.match != null ? 'se entiende ' + Math.round(p.match * 100) + ' %' : ''}${p.tempo && p.tempo > 1.001 ? ` · acelerada ×${p.tempo.toFixed(2).replace('.', ',')}` : ''}${p.cloned ? ' · VOZ CLONADA' : ''}`;
    el.querySelector('.iss').textContent = (p.issues || []).join(' · ');
    el.querySelector('.b-play').onclick = () => { nyStopAudio(); NY.audio = new Audio(fileUrl(p.final)); NY.audio.play().catch(() => {}); };
    el.querySelector('.b-rec').onclick = () => { NY.i = k; $('#nyResults').classList.add('hidden'); $('#nyRec').classList.remove('hidden'); nyShow(); nyAviso('Regraba este tramo y vuelve a pulsar «Terminar y montar».'); };
    el.querySelector('.b-clone').onclick = () => nyClone(k);
    box.append(el);
  });
}
async function nyClone(k) {
  const p = NY.plan[k];
  try {
    showJob(`Rehaciendo el tramo ${k + 1} con tu voz clonada…`, false);
    const r = await caplis.narrClone({ project: state.name, frag: { text: p.text, emo: p.emo } });
    const info = await importMedia(r.file); info.isVoice = true; state.media[info.path] = info;
    for (const lane of state.audioLanes) for (const c of lane) if (c.selfNarr === k) Object.assign(c, { mediaId: info.path, in: 0, out: info.duration });
    Object.assign(p, { final: r.file, cloned: true, issues: [], match: null });
    hideJob(); renderAll(); snapshot(); nyShowResults();
  } catch (e) { hideJob(); toast('No se pudo clonar: ' + cleanErr(e), { err: true }); }
}
function closeNarrYo() {
  if (NY.rec) return;
  nyStopAudio(); nyCloseMic();
  $('#narrYo').classList.add('hidden'); nyUpdateInfo(); renderAll();
}
function initNarrYo() {
  $$('.narrYoOpen').forEach((b) => b.onclick = openNarrYo);
  $('#nyClose').onclick = closeNarrYo; $('#nyDone').onclick = closeNarrYo;
  $('#nyRecBtn').onclick = nyToggle; $('#nyPlay').onclick = nyPlay; $('#nyWatch').onclick = nyWatch;
  $('#nyPrev').onclick = () => nyMove(-1); $('#nyNext').onclick = () => nyMove(1);
  $('#nyFinish').onclick = nyFinish;
  $('#nyBackRec').onclick = () => { $('#nyResults').classList.add('hidden'); $('#nyRec').classList.remove('hidden'); nyShow(); };
  $('#nyVideo').ontimeupdate = (e) => { if (NY.watchEnd != null && e.target.currentTime >= NY.watchEnd) { e.target.pause(); NY.watchEnd = null; } };
  // atajos (capturados antes que los del editor mientras la pantalla está abierta)
  window.addEventListener('keydown', (e) => {
    if ($('#narrYo').classList.contains('hidden') || !$('#nyResults').classList.contains('hidden')) return;
    const k = e.key.toLowerCase(); let used = true;
    if (e.code === 'Space') nyToggle();
    else if (k === 'p') nyPlay();
    else if (k === 'v') nyWatch();
    else if (k === 'enter' || k === 'arrowright') nyMove(1);
    else if (k === 'arrowleft') nyMove(-1);
    else if (k === 'escape') closeNarrYo();
    else used = false;
    if (used) { e.preventDefault(); e.stopImmediatePropagation(); }
  }, true);
  nyUpdateInfo();
}

// ---------- Trabajos / exportar ----------
function showJob(label, cancelable, keepTitle) { jobCancelled = false; jobPrefix = keepTitle ? label : ''; jobT0 = 0; jobLastP = 0; jobStart = jobUpd = performance.now(); jobTxt = label; $('#jobLabel').textContent = label; $('#jobBar').style.width = '0%'; $('#jobCancel').classList.toggle('hidden', !cancelable); $('#job').classList.remove('hidden'); }
function hideJob() { $('#job').classList.add('hidden'); }
let jobT0 = 0, jobLastP = 0;
let jobLabelNow = '';
// Si el porcentaje se queda quieto un rato, dice cuánto lleva: así se ve que no se ha colgado
let jobCancelled = false; // se pulsó Cancelar (aunque el proceso del motor ya hubiera acabado)
let jobStart = 0, jobUpd = 0, jobTxt = '', jobLabelPrev = '', jobPrefix = ''; // jobPrefix: lo que se está haciendo, por encima de las fases técnicas
setInterval(() => {
  if ($('#job').classList.contains('hidden') || !jobStart) return;
  const now = performance.now(); if (now - jobUpd < 8000) return;
  const t = Math.round((now - jobStart) / 1000), lleva = t < 60 ? t + ' s' : Math.floor(t / 60) + ' min ' + String(t % 60).padStart(2, '0') + ' s';
  $('#jobLabel').textContent = jobTxt + ` · lleva ${lleva}` + (t > 40 ? ' (sigue trabajando; en un PC lento o la primera vez tarda más)' : '');
}, 1000);
caplis.onProgress((d) => {
  if (d.p < jobLastP || !jobT0 || (d.label && d.label !== jobLabelNow)) { jobT0 = performance.now(); jobLastP = d.p; } // fase nueva: el cálculo de lo que queda empieza de cero
  if (d.label) jobLabelNow = d.label;
  const p0 = jobLastP; jobLastP = Math.max(jobLastP, d.p);
  $('#jobBar').style.width = Math.round(d.p * 100) + '%';
  const el = (performance.now() - jobT0) / 1000, eta = d.p > 0.04 && el > 2 && d.p > p0 ? el * (1 - d.p) / d.p : null;
  if (d.p > p0 + 0.001 || d.label !== jobLabelPrev) jobUpd = performance.now(); jobLabelPrev = d.label;
  if (d.label) jobTxt = (jobPrefix ? `${jobPrefix} · ${d.label.charAt(0).toLowerCase() + d.label.slice(1)}` : d.label) + ` · ${Math.round(d.p * 100)}%`; // sin «quedan», que se quedaría viejo
  if (d.label) $('#jobLabel').textContent = jobTxt + (eta != null && d.p < 0.99 ? ` · quedan ~${eta < 60 ? Math.ceil(eta) + ' s' : Math.ceil(eta / 60) + ' min'}` : '');
});

function openExportDialog() {
  if (!state.video.length) { toast('Añade al menos un clip de vídeo.', { err: true }); return; }
  if (missingMedia.length) { toast('Antes de descargar, busca los archivos que faltan (aviso de arriba).', { err: true, action: { label: 'Buscarlos', fn: () => relinkMissing() } }); checkMissingMedia(); return; }
  const parts = [fmtLen(totalDur()), aspectName() + ' · ' + state.settings.width + '×' + state.settings.height];
  { const all = state.texts || [], tx = all.filter((t) => !t.img).length, vo = all.filter((t) => t.img && (state.media[t.img] || {}).kind === 'video').length, im = all.length - tx - vo; if (tx) parts.push(tx + (tx === 1 ? ' texto' : ' textos')); if (im) parts.push(im + (im === 1 ? ' imagen' : ' imágenes')); if (vo) parts.push(vo + (vo === 1 ? ' vídeo encima' : ' vídeos encima')); }
  if (state.captions && state.captions.burn && (state.captions.items || []).length) parts.push('con subtítulos');
  $('#expSummary').textContent = parts.join(' · ');
  // sin ningún sonido (p. ej. un álbum de fotos): se avisa, por si se ha olvidado la música
  const silent = !state.video.some((c) => (state.media[c.mediaId] || {}).hasAudio && !c.muted) && !state.audioLanes.some((l) => l.length);
  if (silent) { $('#expSummary').insertAdjacentHTML('beforeend', ' · <b>sin sonido</b> · <a id="expAddMusic">Ponerle música</a>'); $('#expAddMusic').onclick = () => { $('#exportDialog').classList.add('hidden'); openTab('library'); toast('Elige una música y pulsa «+ Añadir»: se pone desde el principio y dura todo el vídeo.'); }; }
  const cur = `${state.settings.width}x${state.settings.height}`;
  $('#expAspect').innerHTML = ASPECTS.map(([v, a, s]) => { const [w, h] = v.split('x'); return `<button data-v="${v}" class="${v === cur ? 'on' : ''}"><span class="ar" style="aspect-ratio:${w}/${h}"></span>${a}<small>${s}</small></button>`; }).join('');
  $$('#expAspect button').forEach((b) => b.onclick = () => { setAspect(b.dataset.v); openExportDialog(); });
  const mk = state.settings.master || (SOLO ? 'shorts' : 'none'); $('#expMaster').value = mk;
  $$('#expMasterPick button').forEach((b) => b.classList.toggle('on', b.dataset.v === mk));
  $('#exportDialog').classList.remove('hidden');
}
async function doExport() {
  const quality = $('#expQuality').value;
  const mk = $('#expMaster').value || 'none';
  if (mk !== (state.settings.master || 'none')) { if (mk === 'none') delete state.settings.master; else state.settings.master = mk; snapshot(); }
  $('#exportDialog').classList.add('hidden');
  pause();
  try {
    showJob('Preparando descarga…', true);
    const t0 = performance.now();
    const r = await caplis.exportVideo(bakeEmojiTexts(exportProject()), quality);
    hideJob();
    if (r.canceled) return;
    showDone(r.path, (performance.now() - t0) / 1000);
  } catch (e) { hideJob(); toast(/SIGKILL|abort/i.test(e.message) ? 'Descarga cancelada.' : 'No se pudo crear el MP4: ' + cleanErr(e), { err: !/SIGKILL|abort/i.test(e.message) }); }
}
// ✓ Aprobar → Noctplan: guarda, exporta el paquete (MP4 alta + portada) y agenda la pieza como «lista» en su canal
async function approveToNoctplan() {
  if (!state.video.length) { toast('Añade al menos un clip de vídeo.', { err: true }); return; }
  pause();
  const fp = await saveProject(true);
  try {
    showJob('Aprobando: exportando en alta…', true);
    const r = await caplis.approveToNoctplan({ ...exportProject(), viralis: state.viralis || null, publicacion: state.publicacion || null, version: state.version || null }, fp || state.filePath, canalActual);
    hideJob();
    if (!r || !r.ok) { toast('No se pudo enviar a Noctplan: ' + ((r && r.error) || 'error'), { err: true }); return; }
    toast(`✓ Aprobado · se publicará en público el ${r.fecha} (Noctplan)`, { link: r.mp4 });
  } catch (e) { hideJob(); toast('Error al aprobar: ' + cleanErr(e), { err: true }); }
}
function showDone(file, secs) {
  $('#doneInfo').textContent = `${file.split(/[\\/]/).pop()} · ${fmtLen(totalDur())} · ${aspectName()} · creado en ${Math.max(1, Math.round(secs))} s`;
  $('#donePlay').onclick = () => caplis.openPath(file);
  $('#doneFolder').onclick = () => caplis.showInFolder(file);
  $('#doneClose').onclick = () => $('#doneDialog').classList.add('hidden');
  $('#doneDialog').classList.remove('hidden');
}
async function exportFrameAtCursor() {
  try {
    showJob('Guardando fotograma…');
    const r = await caplis.exportFrame(bakeEmojiTexts(exportProject()), playT);
    hideJob();
    if (r && r.path) toast('Fotograma guardado: ' + r.path.split(/[\\/]/).pop(), { link: r.path });
  } catch (e) { hideJob(); toast('No se pudo guardar el fotograma: ' + cleanErr(e), { err: true }); }
}
function exportProject() {
  const audio = [];
  state.audioLanes.forEach((lane) => lane.forEach((c) => audio.push({ ...c, role: roleOf(c) })));
  return { name: state.name, settings: state.settings, media: state.media, video: state.video, audio, captions: state.captions || null, texts: state.texts || [], fx: state.fx || [], carousel: state.carousel || null };
}

// ---------- Guardar ----------
function projectThumb() { const c = state.video[0]; const m = c && state.media[c.mediaId]; return m && m.thumb || null; }
function exportProjectState() {
  const video = hoverClip ? state.video.map((v) => (v === hoverClip ? { ...v, fx: hoverFx } : v)) : state.video;
  const o = { name: state.name, settings: state.settings, media: state.media, video, audioLanes: state.audioLanes, captions: state.captions || null, script: state.script || null, narrationPlan: state.narrationPlan || null, texts: state.texts || [], fx: state.fx || [], _thumb: projectThumb() };
  if (state.version) o.version = state.version;
  if (state.viralis) o.viralis = state.viralis;
  if (state.carousel) o.carousel = state.carousel;
  if (state.publicacion) o.publicacion = state.publicacion;
  if (state.beats && state.beats.length) o.beats = state.beats;
  return o;
}
async function saveProject(silent, rename = false) {
  if (previewingVersion) { if (!silent) toast('Estás viendo una versión antigua: restáurala o vuelve a la actual para guardar.'); return null; }
  const p = await caplis.saveProjectAs(exportProjectState(), state.name, state.filePath, rename);
  if (p) { state.filePath = p; setSaved('Guardado ✓'); if (!silent) toast('Proyecto guardado.'); }
  return p;
}
let autosaveT;
function autosave() { clearTimeout(autosaveT); autosaveT = setTimeout(() => { if (inEditor && !previewingVersion && state.video.length + state.audioLanes.flat().length > 0) saveProject(true); }, 1200); }

// ---------- Archivos que faltan (movidos o borrados) ----------
let missingMedia = [];
async function checkMissingMedia() {
  const used = new Set([...state.video, ...state.audioLanes.flat()].map((c) => c.mediaId).concat((state.texts || []).filter((t) => t.img).map((t) => t.img)));
  missingMedia = await caplis.missingMedia([...used]);
  renderTracks();
  $('#missingBox')?.remove();
  if (!missingMedia.length || !inEditor) return;
  const box = document.createElement('div'); box.id = 'missingBox'; box.className = 'missing-box';
  box.innerHTML = `<b>${missingMedia.length === 1 ? 'Falta 1 archivo' : `Faltan ${missingMedia.length} archivos`}</b> de este proyecto (¿los has movido o renombrado?).
    <span class="muted small">${missingMedia.map((p) => esc(p.split(/[\\/]/).pop())).slice(0, 3).join(', ')}${missingMedia.length > 3 ? '…' : ''}</span>
    <button class="primary small" id="missingFind">Buscarlos…</button><button class="ghost small" id="missingClose" title="Ocultar">✕</button>`;
  $('#stage').parentElement.append(box);
  $('#missingClose').onclick = () => box.remove();
  $('#missingFind').onclick = () => relinkMissing();
}
async function relinkMissing(pickedArg) {
  const first = missingMedia[0]; if (!first) return;
  if (!pickedArg) toast('Elige dónde está ahora «' + first.split(/[\\/]/).pop() + '». Los demás se buscan solos en esa carpeta.', { ms: 6000 });
  const picked = pickedArg || (await caplis.openMedia()) || []; if (!picked.length) return;
  const dir = picked[0].replace(/[\\/][^\\/]*$/, '');
  const pairs = [[first, picked[0]]];
  for (const p of missingMedia.slice(1)) pairs.push([p, dir + '\\' + p.split(/[\\/]/).pop()]);
  const notThere = new Set(await caplis.missingMedia(pairs.slice(1).map((x) => x[1])));
  let n = 0;
  for (const [oldP, newP] of pairs) {
    if (notThere.has(newP)) continue;
    let info; try { info = await importMedia(newP); } catch { continue; }
    const old = state.media[oldP] || {};
    delete state.media[oldP]; state.media[info.path] = Object.assign(info, { isVoice: old.isVoice, isMusic: old.isMusic });
    for (const c of [...state.video, ...state.audioLanes.flat()]) if (c.mediaId === oldP) c.mediaId = info.path;
    for (const t of state.texts || []) if (t.img === oldP) t.img = info.path;
    n++;
  }
  preview.dataset.src = ''; renderAll(); snapshot(); await checkMissingMedia();
  toast(n ? `${n} ${n === 1 ? 'archivo encontrado' : 'archivos encontrados'}.${missingMedia.length ? ' Aún faltan ' + missingMedia.length + '.' : ''}` : 'No era ese archivo.', { err: !n });
}

// Rehidrata los medios cargados desde disco (URL file://, miniatura y forma de onda).
async function hydrateMedia() {
  const entries = Object.values(state.media || {});
  await Promise.all(entries.map(async (m) => {
    if (m.url && (m.thumb || m.kind === 'audio')) return;
    try { const fresh = await importMedia(m.path); Object.assign(m, fresh, { isVoice: m.isVoice || fresh.isVoice, isMusic: m.isMusic || fresh.isMusic }); } catch {}
  }));
  activeClipId = null; preview.dataset.src = ''; setPlayhead(); renderMedia(); renderTracks();
  checkMissingMedia();
}
function loadProjectObject(project, filePath, { keepView = false } = {}) {
  const keepT = playT, keepPPS = PPS, keepScroll = $('#tlScroll').scrollLeft;
  pause();
  Object.assign(state, { texts: [], captions: null, script: null, narrationPlan: null, fx: [], version: null, viralis: null, carousel: null, publicacion: null, beats: null, ...project, sel: null, filePath: filePath || null });
  lastSpans = SH ? SH.clipSpans(state.video || []) : {};
  delete state._thumb; delete state._previewOf;
  if (!state.audioLanes || !state.audioLanes.length) state.audioLanes = [[], []];
  if (!state.video) state.video = [];
  if (!state.settings.fit) state.settings.fit = 'contain';
  hydrateMedia();
  $('#stage').style.aspectRatio = `${state.settings.width}/${state.settings.height}`; applyFit();
  $('#tbProject').textContent = state.name || '';
  history.length = 0; hIdx = -1; selText = null; hideTextEditors();
  const hasCaps = state.captions && (state.captions.items || []).length;
  $('#subStyle').classList.remove('hidden'); // el estilo se puede elegir antes de generar
  if (hasCaps && state.captions.style) {
    const st = state.captions.style;
    $('#styleSize').value = Math.round((st.size || 56) * 1080 / state.settings.height); { const v = +$('#styleSize').value; $('#styleSizeV').textContent = v < 44 ? 'Pequeño' : v < 66 ? 'Normal' : v < 92 ? 'Grande' : 'Muy grande'; }
    if (st.pos) $('#stylePos').value = st.pos;
    if (st.color) $('#styleColor').value = '#' + st.color;
    if (st.outline) $('#styleOutline').value = '#' + st.outline;
    $('#styleBox').checked = !!st.box;
    $('#styleMode').value = st.mode || 'clasico'; $$('#styleModePick button').forEach((b) => b.classList.toggle('on', b.dataset.v === $('#styleMode').value));
    $('#styleUpper').checked = !!st.upper;
    $('#styleHi').value = '#' + (st.highlight || 'ffd400'); $('#styleHiWrap').classList.toggle('hidden', !st.mode);
    $('#subBurn').checked = state.captions.burn !== false;
  }
  $('#textEditor').classList.add('hidden');
  renderSubList(); refreshSubSources(); renderTextList();
  $('#btnScript').classList.toggle('hidden', !state.script);
  if (typeof nyUpdateInfo === 'function') nyUpdateInfo();
  renderFxPanel(); updateVersionChip(); refreshSidePanels();
  if (keepView) { playT = Math.min(keepT, totalDur()); PPS = keepPPS; renderAll(); snapshot(true); setSaved('Guardado ✓'); $('#tlScroll').scrollLeft = keepScroll; }
  else { playT = 0; renderAll(); snapshot(true); setSaved('Guardado ✓'); setTimeout(zoomFit, 50); }
  if ($('[data-panel=versions]') && !$('[data-panel=versions]').classList.contains('hidden')) renderVersions();
}

// ---------- Puente con Claude Code ----------
function publishState() {
  try {
    caplis.publishState({
      name: state.name, filePath: state.filePath, settings: state.settings, duration: totalDur(), view: inEditor ? 'editor' : 'home', playT, playing,
      version: state.version, previewingVersion, fx: (state.fx || []).length,
      previewSrc: preview.dataset.src || null, previewReady: preview.readyState,
      videoClips: state.video.length, audioClips: state.audioLanes.flat().length, texts: (state.texts || []).length,
      captions: (state.captions && state.captions.items || []).length,
      media: Object.values(state.media).map((m) => ({ path: m.path, name: m.name, kind: m.kind, duration: m.duration })),
    });
  } catch {}
}
function initBridge() {
  caplis.onBridgeLoad(async (d) => {
    if (!d || !d.project) return;
    const same = inEditor && state.filePath && d.filePath && state.filePath.toLowerCase() === d.filePath.toLowerCase();
    // Si estabas en otro proyecto, se guarda antes de cambiar.
    if (inEditor && !same && !previewingVersion && state.video.length + state.audioLanes.flat().length) { clearTimeout(autosaveT); await saveProject(true); }
    exitVersionPreview(true);
    const wasPlaying = playing;
    loadProjectObject(d.project, d.filePath, { keepView: same && d.reload });
    if (d.seek != null) seek(+d.seek);
    showEditor();
    if (d.reload) {
      const who = d.author === 'usuario' ? 'Restaurado' : 'Claude';
      toast(`${who}${d.version ? ' · v' + d.version : ''}: ${d.message || 'proyecto actualizado'}`, { claude: true, ms: 9000, action: { label: 'Ver versiones', fn: () => { openTab('versions'); renderVersions(); } } });
      const b = $('#verBadge'); b.textContent = '●'; b.classList.remove('hidden');
      if (wasPlaying || d.autoplay) setTimeout(play, 400);
    } else {
      toast('Proyecto cargado desde Claude Code: ' + (d.project.name || ''));
      if (d.autoplay) setTimeout(play, 600);
    }
    publishState();
  });
  caplis.onBridgeToast((d) => toast(d.message, { err: d.err, link: d.link }));
  // Control remoto desde Claude Code (sin tocar el ratón del usuario)
  caplis.onBridgeControl((d) => {
    if (d.home) showHome();
    if (d.tab) { const b = $(`.tabs button[data-tab="${d.tab}"]`); if (b) b.click(); }
    if (d.narrar) openNarrYo();
    if (d.seek != null) seek(+d.seek);
    if (d.zoomFit) zoomFit();
    if (d.select && /^slide:/.test(d.select)) { goSlide(+String(d.select).split(':')[1] - 1); }
    else if (d.select) { const [kind, idx] = String(d.select).split(':'); if (kind === 'video' && state.video[+idx]) select('video', state.video[+idx].id); else if (kind === 'none') select(null); else { const [lane, i] = (idx || '0.0').split('.').map(Number); const c = state.audioLanes[lane] && state.audioLanes[lane][i]; if (c) select('audio', c.id, lane); } }
    if (d.hoverScrub != null && d.hoverScrub < 0) $('#scrub').classList.remove('dragging');
    else if (d.hoverScrub != null) { const pct = clamp(+d.hoverScrub, 0, 1) * 100; $('#scrub').classList.add('dragging'); $('#scrubHover').style.width = pct + '%'; $('#scrubTip').style.left = pct + '%'; $('#scrubTip').textContent = fmtShort(+d.hoverScrub * totalDur()); }
    if (d.hoverScrub === null || d.clearHover) $('#scrub').classList.remove('dragging');
    if (d.play) play();
    if (d.pause) pause();
    publishState();
  });
  publishState();
  setInterval(publishState, 2500);
}

// ---------- Biblioteca de sonidos ----------
let libData = null; const libAudio = new Audio();
let libPlayingPath = null;
function initLibrary() {
  $('#libReload').onclick = () => { libData = null; loadLibrary(); };
  $('#libSearch').addEventListener('input', renderLibrary);
  libAudio.addEventListener('ended', () => { libPlayingPath = null; renderLibrary(); });
}
async function loadLibrary() {
  const box = $('#libGroups'); box.innerHTML = '<p class="muted small">Cargando…</p>';
  try { libData = await caplis.audioLibrary(); libUso = (await caplis.audioUsage?.()) || {}; renderLibrary(); }
  catch (e) { box.innerHTML = '<p class="muted small">No se pudo leer la biblioteca: ' + esc(e.message) + '</p>'; }
}
// Galería de pistas (28/11/2026): filtros Todas / Música / Efectos / Usadas / Sin usar y, en cada pista, en qué
// proyectos se ha usado. La música usada que no está en la biblioteca sale en su propio grupo.
let libUso = {}, libFiltro = 'todas';
const niceGroup = (n) => ({ musica: 'Música', interfaz: 'Interfaz (clics)', transiciones: 'Transiciones (whoosh)', golpes: 'Golpes', comedia: 'Comedia' })[n] || (n ? n[0].toUpperCase() + n.slice(1) : n);
const ES_MUSICA = /(m[uú]sica|music|cancion|canci[oó]n|song|beat|track|loop|bgm|ost|tema|edit)/i;
// nombre legible: «fs-118934-whoosh-boom-wav-1.wav» → «Whoosh boom»
const niceSoundName = (n) => { const t = String(n || '').replace(/\.[^.]+$/, '').replace(/^(fs|freesound|mixkit|pixabay)[-_]\d+[-_]/i, '').replace(/[-_](wav|mp3|ogg|flac)([-_]\d+)?$/i, '').replace(/[-_]\d{3,}$/, '').replace(/\s*\((voz mejorada|limpia|mejorad)[^)]*\)/gi, '').replace(/[\s_-]+[0-9a-f]{10,}$/i, '').replace(/^Narracion\b(.*)$/, 'Narración: «$1…»').replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').replace('« ', '«').trim(); return t ? t[0].toUpperCase() + t.slice(1) : n; };
const esMusica = (it, g) => ES_MUSICA.test(g || '') || ES_MUSICA.test(it.name) || (libUso[it.path.toLowerCase()]?.uses || []).some((u) => u.role === 'music');
function usoDe(it) { return (libUso[it.path.toLowerCase()] || {}).uses || []; }
function pasaFiltro(it, g) {
  const n = usoDe(it).length;
  if (libFiltro === 'usadas') return n > 0;
  if (libFiltro === 'nuevas') return n === 0;
  if (libFiltro === 'musica') return esMusica(it, g);
  if (libFiltro === 'sfx') return !esMusica(it, g);
  return true;
}
function renderLibrary() {
  if (!libData) return;
  // búsqueda por palabras, sin acentos, también en la carpeta: «musica suave» encuentra música/ambiente suave
  const fold = (x) => String(x || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const qw = fold($('#libSearch').value).split(/\s+/).filter(Boolean), q = qw.length > 0;
  const hit = (it, g) => { const hay = fold(`${it.name} ${it.folder || ''} ${g}`); return qw.every((w) => hay.includes(w) || (w === 'musica' && /music|bucle|loop/.test(hay))); };
  const box = $('#libGroups'); box.innerHTML = '';
  const enLib = new Set(libData.groups.flatMap((g) => g.items.map((it) => it.path.toLowerCase())));
  const fuera = Object.values(libUso).filter((u) => !enLib.has(u.path.toLowerCase()));
  const usadas = Object.keys(libUso).length;
  $('#libStats').textContent = `${libData.total} sonidos${usadas ? ` · ${usadas} ${usadas === 1 ? 'usado' : 'usados'} en tus proyectos` : ''} · arrástralos a la línea de tiempo`;
  $$('#libFiltro button').forEach((b) => { b.classList.toggle('on', b.dataset.v === libFiltro); b.onclick = () => { libFiltro = b.dataset.v; renderLibrary(); }; });
  renderLibRoots();
  if (!libData.total && !fuera.length) { box.innerHTML = '<p class="muted small">No hay sonidos todavía. Pulsa «Añadir carpeta» y elige la carpeta donde guardas tu música o tus efectos.</p>'; return; }
  if (libFiltro === 'musica' || (q && qw.includes('musica'))) box.insertAdjacentHTML('beforeend', '<p class="muted small lib-music-tip">Noctcut trae unas bases cortas que se repiten solas hasta el final. ¿Ya tienes tu canción (MP3)? Pulsa «Importar música o sonido» o arrástrala a la línea de tiempo. ¿No tienes? Descárgala gratis de uno de los enlaces de arriba.</p>');
  $$('.lib-music-tip [data-url]', box).forEach((a) => a.onclick = () => caplis.openExternal(a.dataset.url));
  let shown = 0;
  const grupos = [...(fuera.length ? [{ name: 'De tus proyectos', items: fuera.map((u) => ({ path: u.path, name: `${u.uses[0].project} · ${u.name}`, folder: '' })) }] : []), ...libData.groups];
  grupos.forEach((g, gi) => {
    const items = g.items.filter((it) => (!q || hit(it, g.name)) && pasaFiltro(it, g.name));
    if (!items.length) return; shown += items.length;
    const det = document.createElement('details'); det.className = 'lib-group'; if (q || gi === 0) det.open = true;
    det.innerHTML = `<summary>${esc(niceGroup(g.name))}<span class="lg-count">${items.length}</span></summary>`;
    const list = document.createElement('div'); list.className = 'lib-items';
    for (const it of items.slice(0, q ? 200 : 400)) {
      const on = libPlayingPath === it.path;
      const row = document.createElement('div'); row.className = 'lib-item' + (on ? ' playing' : '');
      const us = usoDe(it);
      const badge = us.length ? `<span class="li-uso" title="${esc('Usada en:\n' + us.map((u) => '· ' + u.project + (u.role ? ' (' + u.role + ')' : '')).join('\n'))}">✓ ${us.length}</span>` : '<span class="li-uso nueva" title="Aún no se ha usado en ningún proyecto">nueva</span>';
      row.draggable = true; row.addEventListener('dragstart', (e) => { e.dataTransfer.setData('text/libpath', it.path); e.dataTransfer.setData('text/libfolder', g.name || ''); });
      row.innerHTML = `<button class="li-play" title="${on ? 'Parar' : 'Escuchar'}">${icon(on ? 'pause' : 'play')}</button><span class="li-name" title="${esc(niceSoundName(it.name))}">${esc(niceSoundName(it.name))}</span>${badge}<button class="li-add" title="Añadir a la línea de tiempo, en el cursor">${icon('plus')} Añadir</button>`;
      $('.li-play', row).onclick = () => toggleLibPlay(it.path);
      $('.li-add', row).onclick = () => addLibraryAudio(it.path, null, g.name);
      list.append(row);
    }
    det.append(list); box.append(det);
  });
  if (!shown) box.innerHTML = '<p class="muted small">Sin resultados.</p>';
}
async function toggleLibPlay(p) {
  if (libPlayingPath === p) { libAudio.pause(); libPlayingPath = null; renderLibrary(); return; }
  libAudio.src = await caplis.audioUrl(p); libAudio.volume = previewVol; libAudio.play().catch(() => {}); libPlayingPath = p; renderLibrary();
}
async function addLibraryAudio(p, at = null, folder = '', laneWanted = null) {
  let info; try { info = await importMedia(p); } catch (e) { toast('No se pudo añadir: ' + cleanErr(e), { err: true }); return; }
  state.media[info.path] = info;
  const music = ES_MUSICA.test(folder || '') || ES_MUSICA.test(info.name) || info.isMusic;
  // la primera música del proyecto va desde el principio (o si se suelta cerca de él)
  const firstMusic = music && !state.audioLanes.some((l) => l.some((c) => roleOf(c) === 'music'));
  let start = at == null ? snapTime(playT) : snapTime(at);
  if (music && ((firstMusic && at == null) || start < 1.5)) start = 0;
  const busy = (l) => state.audioLanes[l] && state.audioLanes[l].some((c) => start < c.start + (c.out - c.in) && start + info.duration > c.start);
  const lane = laneWanted != null && !busy(laneWanted) ? laneWanted : freeLaneAt(start, info.duration);
  const clip = { id: uid(), mediaId: info.path, in: 0, out: info.duration, start, volume: music ? 0.5 : 1, fadeIn: 0, fadeOut: music ? 1 : 0, ...(music ? { role: 'music', ducking: true } : { role: 'sfx' }) };
  state.audioLanes[lane].push(clip);
  if (music) fitMusicToVideo();
  renderAll(); snapshot();
  const short = music && videoDur() - (start + info.duration) > 1;
  toast((music ? 'Música' : 'Sonido') + ' añadid' + (music ? 'a' : 'o') + ' en ' + fmtT(start) + (music ? (short ? `. Dura ${fmtLen(info.duration)} y tu vídeo ${fmtShort(videoDur())}.` : ' (baja sola cuando hay voz).') : '.'),
    short ? { action: { label: 'Repetirla hasta el final', fn: () => { loopMusic(clip, lane); renderAll(); snapshot(); } }, ms: 9000 }
      // álbum de fotos: cambiar de foto con el golpe de la música queda mucho mejor
      : music && state.video.filter((c) => (state.media[c.mediaId] || {}).kind === 'image').length >= 3 ? { action: { label: 'Cambiar de foto al ritmo', fn: () => cutsToBeat(clip) }, ms: 12000 } : {});
}
// Carpetas de la biblioteca: el pack incluido y las del usuario
function renderLibRoots() {
  let el = $('#libRoots'); if (!el) { el = document.createElement('div'); el.id = 'libRoots'; el.className = 'lib-roots'; $('#libGroups').before(el); }
  const mine = (libData && libData.userRoots) || [];
  el.innerHTML = `<div class="lr-list">${mine.map((d) => `<span class="lr-chip" title="${esc(d)}">${esc(d.split(/[\/]/).pop())}<button data-rm="${esc(d)}" title="Quitar de la biblioteca (no borra nada)">×</button></span>`).join('')}
    <button id="libImportFile" class="primary small">＋ Importar música o sonido…</button><button id="libAddRoot" class="ghost small" title="Muestra aquí todos los audios de una carpeta tuya">＋ Añadir carpeta</button></div>
    <div class="lr-free muted small">Música gratis y legal: <a data-url="https://www.youtube.com/audiolibrary">Biblioteca de YouTube</a> · <a data-url="https://pixabay.com/music/">Pixabay Music</a> · <a data-url="https://freesound.org/">Freesound</a></div>`;
  $('#libImportFile', el).onclick = async () => { const files = await caplis.openMedia({ audio: true }); for (const f of files || []) { if (/\.(mp3|wav|m4a|aac|flac|ogg|opus)$/i.test(f)) await addLibraryAudio(f); else toast('Eso no es un audio: impórtalo desde Medios.', { err: true }); } };
  $('#libAddRoot', el).onclick = async () => { const r = await caplis.audioAddRoot(); if (r) { libData = null; loadLibrary(); } };
  $$('[data-rm]', el).forEach((b) => b.onclick = async () => { await caplis.audioRemoveRoot(b.dataset.rm); libData = null; loadLibrary(); });
  $$('[data-url]', el).forEach((a) => a.onclick = () => caplis.openExternal(a.dataset.url));
}

// ---------- Texto en pantalla ----------
// Plantillas, animaciones y fuentes vienen del catálogo (lib/catalog.js): las mismas que usa Claude y la exportación.
let TEMPLATES = {};
let selText = null;
function initTextPanel() {
  $$('#txPos button').forEach((b) => b.onclick = () => { const t = currentText(); if (!t) return; t.x = 0.5; t.y = +b.dataset.y; selectText(t.id); renderTextLayer(); snapshot(); });
  $('#txAtEnd').onclick = (e) => { e.preventDefault(); const t = currentText(); if (!t) return; const vd = videoDur(); if (vd <= 0) return; const d = Math.min(t.end - t.start, vd); t.end = Math.round(vd * 100) / 100; t.start = Math.max(0, Math.round((t.end - d) * 100) / 100); selectText(t.id); renderTracks(); renderTextLayer(); setPlayhead(); snapshot(); toast(`El texto sale en los últimos ${fmtDur(d)} del vídeo.`); };
  $('#txAtCursor').onclick = (e) => { e.preventDefault(); const t = currentText(); if (!t) return; const d = t.end - t.start; t.start = Math.round(playT * 10) / 10; t.end = t.start + d; selectText(t.id); renderTracks(); renderTextLayer(); snapshot(); };
  TEMPLATES = (CAT && CAT._raw.TEXT_TEMPLATES) || {};
  const box = $('#txTemplates');
  box.innerHTML = Object.entries(TEMPLATES).filter(([k]) => !(SOLO && /roblox/i.test(k))).map(([k, t]) => {
    const st = `color:#${t.color};text-shadow:0 1px 2px #${t.outline},0 0 1px #${t.outline};${t.font ? `font-family:'${t.font}';` : ''}${t.italic ? 'font-style:italic;' : ''}${t.box ? `background:#${t.box};padding:0 4px;` : ''}${t.glow ? `text-shadow:0 0 6px #${t.outline},0 0 12px #${t.outline};` : ''}`;
    const sample = t.text.length > 9 ? t.text.slice(0, 8) + '…' : t.text;
    return `<button data-tpl="${k}" title="${esc(t.name)} · ${esc((CAT.textAnims || {})[t.anim] || '')}"><span class="tp-prev" style="${st}">${esc(sample)}</span>${esc(t.name)}</button>`;
  }).join('');
  $$('#txTemplates button').forEach((b) => b.onclick = () => addText(b.dataset.tpl));
  $('#txAnim').innerHTML = Object.entries((CAT && CAT.textAnims) || { fade: 'Fundido' }).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('');
  $('#txFont').innerHTML = ((CAT && CAT.fonts) || ['Arial']).map((f) => `<option value="${esc(f)}" style="font-family:'${esc(f)}'">${esc(f)}</option>`).join('');
  $('#txDone').onclick = () => { selText = null; $('#textEditor').classList.add('hidden'); renderTextList(); renderTextLayer(); };
  $('#txDelete').onclick = deleteText;
  $('#txWhole').onclick = (e) => { e.preventDefault(); const t = currentText(); if (!t) return; t.start = 0; t.end = Math.max(0.5, totalDur()); selectText(t.id); renderTextList(); renderTextLayer(); renderTracks(); snapshot(); toast('El texto se ve durante todo el vídeo.'); };
  initImgEditor();
  const upd = () => { const t = currentText(); if (!t) return; captureTextEditor(t); renderTextList(); renderTextLayer(); renderTracks(); };
  $('#txEmoji').innerHTML = ['🔥', '😂', '😱', '👀', '❤️', '✨', '💀', '👇', '✅', '❌', '🎉', '💯', '🤯', '😍'].map((e) => `<button type="button">${e}</button>`).join('');
  $('#txEmoji').onclick = (e) => {
    const b = e.target.closest('button'); if (!b) return;
    const ta = $('#txText'), a = ta.selectionStart ?? ta.value.length, z = ta.selectionEnd ?? a;
    const pre = ta.value.slice(0, a), ins = (pre && !/\s$/.test(pre) ? ' ' : '') + b.textContent;
    ta.value = pre + ins + ta.value.slice(z); ta.selectionStart = ta.selectionEnd = a + ins.length;
    ta.dispatchEvent(new Event('input')); ta.dispatchEvent(new Event('change')); ta.focus();
  };
  ['txText', 'txStart', 'txDur', 'txSize', 'txAnim', 'txColor', 'txOutline', 'txFont', 'txBox', 'txBoxOn', 'txGlow'].forEach((id) => { $('#' + id).addEventListener('input', upd); $('#' + id).addEventListener('change', () => { upd(); snapshot(); }); });
  $('#txAnim').addEventListener('change', () => { const t = currentText(); if (t) { seek(t.start); if (!playing) { play(); setTimeout(() => { if (playing) pause(); }, 1300); } } });
}
function hideTextEditors() { $('#textEditor')?.classList.add('hidden'); $('#imgEditor')?.classList.add('hidden'); }
function currentText() { return (state.texts || []).find((t) => t.id === selText); }
async function addImageOverlay(pathArg) {
  const files = pathArg ? [pathArg] : (await caplis.openMedia()) || []; const f = files[0]; if (!f) return;
  let info; try { info = await importMedia(f); } catch (e) { toast('No se pudo abrir la imagen: ' + cleanErr(e), { err: true }); return; }
  if (info.kind === 'audio') { toast('Elige una imagen o un vídeo. La música va en Sonidos.', { err: true }); return; }
  state.media[info.path] = state.media[info.path] || info;
  state.texts = state.texts || [];
  const start = Math.round(playT * 10) / 10, total = Math.max(videoDur(), start + 1);
  if (info.kind === 'video') { // vídeo encima: abajo a la derecha, como una cámara; su sonido a una pista de voz
    const len = Math.max(0.5, Math.min(info.duration || 5, total - start > 0.5 ? total - start : info.duration || 5));
    addPipVideo(info, start, 0, len);
    toast('Vídeo puesto encima (abajo a la derecha)' + (info.hasAudio ? '; su sonido va en una pista de audio.' : '.') + ' Arrástralo en el visor para moverlo.');
    return;
  }
  const logo = /\.png$/i.test(f) || /logo|marca|watermark/i.test(info.name); // PNG con transparencia: suele ser un logo
  // el logo va a la primera esquina libre: que no pise un título ya puesto (arriba suelen ir los títulos)
  const W_ = state.settings.width, busyAt = (cx, cy) => (state.texts || []).some((x) => !x.img && Math.abs((x.y ?? 0.5) - cy) < 0.13 && Math.abs((x.x ?? 0.5) - cx) < Math.min(1, String(x.text || '').length * (x.size || 64) * state.settings.height / 1080 * 0.55 / W_) / 2 + 0.1);
  const corner = [[0.85, 0.1], [0.15, 0.1], [0.85, 0.7], [0.15, 0.7]].find(([cx, cy]) => !busyAt(cx, cy)) || [0.85, 0.1];
  const t = { id: uid(), img: info.path, text: '', start: logo ? 0 : start, end: logo ? total : start + 3, x: logo ? corner[0] : 0.5, y: logo ? corner[1] : 0.5, w: logo ? 0.18 : 0.4, opacity: 1 };
  state.texts.push(t); renderMedia(); selectText(t.id); renderHeads(); renderTracks(); snapshot(); seek(Math.max(t.start, Math.min(playT, t.end - 0.1)));
  toast(logo ? 'Logo puesto en la esquina durante todo el vídeo. Cámbialo en el panel o arrástralo en el visor.' : 'Imagen añadida en el cursor (3 s). Arrástrala en el visor para moverla.');
}
function fillImgEditor(t) {
  $('#imgEditor').classList.remove('hidden'); setTimeout(() => $('#imgEditor').scrollIntoView({ block: 'nearest', behavior: 'smooth' }), 30);
  const mm = state.media[t.img] || {}; $('#imName').textContent = (mm.kind === 'video' ? '🎥 ' : '') + (mm.name || 'Imagen');
  $('#imStart').value = t.start.toFixed(1).replace('.', ','); $('#imDur').value = (t.end - t.start).toFixed(1).replace('.', ',');
  $('#imSize').value = Math.round((t.w ?? 0.25) * 100); $('#imOpacity').value = Math.round((t.opacity ?? 1) * 100);
  $('#imKeyWrap').classList.toggle('hidden', mm.kind !== 'video'); $('#imKey').checked = !!t.key;
  $$('#imPos button').forEach((b) => b.classList.toggle('on', Math.abs(+b.dataset.x - (t.x ?? 0.5)) < 0.04 && Math.abs(+b.dataset.y - (t.y ?? 0.5)) < 0.04));
}
function initImgEditor() {
  $('#btnAddImg').onclick = () => addImageOverlay();
  const upd = (snap) => { const t = currentText(); if (!t || !t.img) return;
    const s = Math.max(0, parseFloat($('#imStart').value.replace(',', '.')) || 0), d = Math.max(0.3, parseFloat($('#imDur').value.replace(',', '.')) || 3);
    t.start = s; t.end = s + d; t.w = +$('#imSize').value / 100; t.opacity = +$('#imOpacity').value / 100;
    if ($('#imKey').checked) t.key = '00ff00'; else delete t.key;
    renderTextLayer(); renderTracks(); renderTextList(); if (snap) snapshot(); };
  ['imStart', 'imDur', 'imSize', 'imOpacity', 'imKey'].forEach((id) => { $('#' + id).addEventListener('input', () => upd(false)); $('#' + id).addEventListener('change', () => upd(true)); });
  $$('#imPos button').forEach((b) => b.onclick = () => { const t = currentText(); if (!t) return; t.x = +b.dataset.x; t.y = +b.dataset.y; fillImgEditor(t); renderTextLayer(); snapshot(); });
  $('#imAtCursor').onclick = (e) => { e.preventDefault(); const t = currentText(); if (!t) return; const d = t.end - t.start; t.start = Math.round(playT * 10) / 10; t.end = t.start + d; fillImgEditor(t); renderTracks(); renderTextLayer(); snapshot(); };
  $('#imAll').onclick = (e) => { e.preventDefault(); const t = currentText(); if (!t) return; t.start = 0; t.end = Math.max(0.5, videoDur()); fillImgEditor(t); renderTracks(); renderTextLayer(); snapshot(); };
  $('#imDone').onclick = () => { selText = null; $('#imgEditor').classList.add('hidden'); renderTextList(); renderTextLayer(); renderTracks(); };
  $('#imDelete').onclick = deleteText;
}
function addText(tpl = 'simple') {
  state.texts = state.texts || [];
  const p = TEMPLATES[tpl] || TEMPLATES.simple || { text: 'Texto', size: 64, x: 0.5, y: 0.5, color: 'ffffff', outline: '000000', anim: 'fade', dur: 3 };
  // en el cursor; si está al final (o pasado), dentro del vídeo, para que se vea
  const atEnd = state.video.length && videoDur() > 0.5 && playT > videoDur() - 0.5;
  const tot = atEnd ? videoDur() : totalDur(), start = Math.round((tot > 0.5 && playT > tot - 0.5 ? Math.max(0, tot - p.dur) : playT) * 10) / 10;
  const t = { id: uid(), text: p.text, start, end: start + p.dur, x: p.x, y: p.y, size: p.size, color: p.color, outline: p.outline, anim: p.anim, italic: !!p.italic };
  for (const k of ['font', 'box', 'glow']) if (p[k] != null) t[k] = p[k];
  keepInFrame(t);
  state.texts.push(t); selectText(t.id); renderHeads(); renderTracks(); snapshot();
  seek(start + Math.min(0.6, (t.end - t.start) / 2)); // que se vea ya en el visor (la animación de entrada empieza invisible)
  setTimeout(() => { $('#textEditor').scrollIntoView({ block: 'nearest', behavior: 'smooth' }); $('#txText').focus(); $('#txText').select(); }, 30);
  const wantEnd = wantEndScreen; wantEndScreen = false;
  if (atEnd && wantEnd) endScreen(t, p.dur); // vino de «Pantalla final» (Medios): sin preguntar
  else if (atEnd) toast('Texto añadido en ' + fmtT(start) + ', antes del final para que se vea. ¿Es una pantalla final («¡Suscríbete!»)?', { action: { label: 'Ponerlo después del vídeo (+' + p.dur + ' s)', fn: () => endScreen(t, p.dur) } });
  else toast('Texto añadido en ' + fmtT(start) + ': escribe el tuyo en el recuadro de la izquierda.');
}
// Pantalla final: alarga el vídeo con la última imagen quieta y pone el texto ahí
async function endScreen(t, d) {
  const v0 = videoDur(); await holdLastFrame(d);
  if (videoDur() < v0 + d - 0.05) return; // no se pudo alargar (ya avisó)
  t.start = Math.round(v0 * 10) / 10; t.end = t.start + d;
  if (selText === t.id) selectText(t.id);
  renderTracks(); renderTextLayer(); snapshot(); seek(t.start + Math.min(0.6, d / 2));
  toast(`Pantalla final lista: «${(t.text || '').slice(0, 30)}» sobre la última imagen quieta (${d} s). Cambia los segundos en el texto.`);
}
// Un texto que acaba después del vídeo no se ve entero: avisar y ofrecer alargar el vídeo
let pastEndWarned = '', wantEndScreen = false;
function warnPastEnd(t) {
  const vd = videoDur(), over = t.end - vd;
  if (!state.video.length || vd <= 0 || over < 0.15) { if (pastEndWarned.startsWith(t.id)) { pastEndWarned = ''; const el = $('#toast'); if (el && el.textContent.startsWith('El vídeo acaba en')) el.classList.add('hidden'); } return; } // ya cabe: fuera el aviso viejo
  const key = t.id + ':' + t.end.toFixed(1); if (pastEndWarned === key) return; pastEndWarned = key;
  toast(`El vídeo acaba en ${fmtShort(vd)}: ${t.start >= vd ? 'este texto no se verá' : 'el final de este texto no se verá'}.`, { action: { label: `Alargar el vídeo ${(Math.ceil(over * 10) / 10).toFixed(1).replace('.', ',')} s (última imagen quieta)`, fn: async () => { await holdLastFrame(Math.ceil(over * 10) / 10); renderTextLayer(); } } });
}
function selectText(id) {
  selText = id; const t = currentText(); if (!t) return;
  state.sel = { kind: 'text', id };
  openTab('text');
  if (t.img) { $('#textEditor').classList.add('hidden'); fillImgEditor(t); renderTextList(); renderTextLayer(); renderTracks(); return; }
  $('#imgEditor').classList.add('hidden');
  $('#textEditor').classList.remove('hidden');
  $('#txText').value = t.text; $('#txStart').value = t.start.toFixed(1).replace('.', ','); $('#txDur').value = (t.end - t.start).toFixed(1).replace('.', ',');
  $('#txSize').value = t.size; $('#txAnim').value = t.anim || 'none'; $('#txColor').value = '#' + t.color; $('#txOutline').value = '#' + t.outline;
  $('#txFont').value = t.font || 'Arial';
  $('#txBoxOn').checked = !!(t.box && t.box !== 'none'); if (t.box && t.box !== 'none') $('#txBox').value = '#' + t.box;
  $('#txGlow').checked = !!t.glow;
  $$('#txPos button').forEach((b) => b.classList.toggle('on', Math.abs(+b.dataset.y - (t.y ?? 0.5)) < 0.08 && Math.abs((t.x ?? 0.5) - 0.5) < 0.05));
  renderTextList(); renderTextLayer(); renderTracks();
}
function captureTextEditor(t) {
  t.text = $('#txText').value; const s = Math.max(0, parseFloat($('#txStart').value.replace(',', '.')) || 0); const d = Math.max(0.3, parseFloat($('#txDur').value.replace(',', '.')) || 3);
  t.start = s; t.end = s + d; t.size = +$('#txSize').value; t.anim = $('#txAnim').value;
  t.color = $('#txColor').value.replace('#', ''); t.outline = $('#txOutline').value.replace('#', '');
  t.font = $('#txFont').value === 'Arial' ? undefined : $('#txFont').value;
  t.box = $('#txBoxOn').checked ? $('#txBox').value.replace('#', '') : undefined;
  t.glow = $('#txGlow').checked || undefined;
  keepInFrame(t);
  warnPastEnd(t);
}
// Un texto descentrado (p. ej. el rótulo inferior) no se sale por el lado: en vertical el mismo texto ocupa mucho más.
function keepInFrame(t) {
  if (t.img || Math.abs((t.x ?? 0.5) - 0.5) < 0.01) return;
  const { width: W, height: H } = state.settings, longest = Math.max(...String(t.text || '').split('\n').map((l) => [...l].length));
  const w = Math.min(0.92, longest * (t.size || 64) * H / 1080 * 0.55 / W);
  t.x = Math.round(Math.min(Math.max(t.x, w / 2 + 0.04), 1 - w / 2 - 0.04) * 1000) / 1000;
}
function deleteText() { if (!selText) return; state.texts = (state.texts || []).filter((t) => t.id !== selText); selText = null; if (state.sel && state.sel.kind === 'text') state.sel = null; $('#textEditor').classList.add('hidden'); $('#imgEditor').classList.add('hidden'); renderTextList(); renderTextLayer(); renderHeads(); renderTracks(); snapshot(); }
function renderTextList() {
  const box = $('#textList'); if (!box) return; box.innerHTML = '';
  const list = [...(state.texts || [])].sort((a, b) => a.start - b.start);
  list.forEach((t) => {
    const row = document.createElement('div'); row.className = 'text-row' + (t.id === selText ? ' sel' : '');
    row.innerHTML = `<span class="tr-txt">${t.img ? ((state.media[t.img] || {}).kind === 'video' ? '🎥 ' : '🖼 ') + esc((state.media[t.img] || {}).name || 'imagen') : esc(t.text || '(vacío)')}</span><span class="tr-time">${fmtShort(t.start)}</span>`;
    row.onclick = () => { seek(t.start + 0.05); selectText(t.id); };
    box.append(row);
  });
}
// Vista previa de un texto con su animación (aproxima lo que hace el ASS de la exportación).
function renderTextLayer() {
  const layer = $('#textLayer'); if (!layer) return; layer.innerHTML = '';
  const stageH = $('#stage').clientHeight || 400, H = state.settings.height;
  const still = !!state.carousel && !playing; // carrusel en pausa: los textos se ven como en la imagen exportada
  (SH ? SH.effectiveTexts(state) : (state.texts || [])).forEach((t0) => {
    if (t0.hidden || playT < t0.start || playT > t0.end) return;
    const t = still ? { ...t0, anim: 'none' } : t0;
    const src = t0.auto ? null : (state.texts || []).find((x) => x.id === t0.id);
    if (t0.img && (state.media[t0.img] || {}).kind === 'video') return; // los vídeos encima van en su capa (renderPip)
    if (t0.img) { // imagen encima: mismo tamaño, sitio y fundido que en el MP4
      const m = state.media[t0.img] || {}; const st = $('#stage');
      const im = document.createElement('img'); im.className = 'img-item' + (t0.id === selText ? ' sel' : ''); im.src = m.url || m.thumb || ''; im.draggable = false;
      const fd = Math.min(0.3, (t0.end - t0.start) / 3), loc = playT - t0.start;
      im.style.width = (st.clientWidth * (t0.w ?? 0.25)) + 'px'; im.style.left = ((t0.x ?? 0.5) * 100) + '%'; im.style.top = ((t0.y ?? 0.5) * 100) + '%';
      const fin = t0.start > 0.05 ? clamp(loc / fd, 0, 1) : 1, fout = t0.end < videoDur() - 0.05 ? clamp((t0.end - playT) / fd, 0, 1) : 1;
      im.style.opacity = String((t0.opacity ?? 1) * (still ? 1 : Math.min(fin, fout)));
      if (src) im.onmousedown = (e) => startDragText(e, src, im);
      layer.append(im); return;
    }
    const el = document.createElement('div'); el.className = 'text-item' + (t.id === selText ? ' sel' : '') + (t0.auto ? ' auto' : '');
    const fk = fontK(t.font), px = t.size * stageH / 1080 * fk; // el tamaño va en «píxeles de 1080 de alto», como en el MP4 (subtitles.js: size·H/1080)
    el.style.lineHeight = (1 / fk).toFixed(3);
    const local = playT - t.start, dur = t.end - t.start, ms = local * 1000;
    let text = t.text;
    el.style.left = (t.x * 100) + '%'; el.style.top = (t.y * 100) + '%';
    const ax = t.align === 'left' ? '0%' : t.align === 'right' ? '-100%' : '-50%';
    if (t.align) el.style.textAlign = t.align;
    if (t.wrap) el.style.maxWidth = 'none';
    el.style.fontWeight = t.bold === false ? '400' : '700';
    el.style.fontSize = px + 'px';
    el.style.fontStyle = t.italic ? 'italic' : 'normal';
    if (t.font) el.style.fontFamily = `'${t.font}', Arial, sans-serif`;
    el.style.color = '#' + t.color;
    const box = t.box && t.box !== 'none';
    if (box) { el.style.background = '#' + t.box; el.style.padding = `${px * 0.12}px ${px * 0.25}px`; el.style.webkitTextStroke = '0'; }
    else el.style.webkitTextStroke = Math.max(1.5, px * 0.05 * 2) + 'px #' + t.outline;
    if (t.glow) el.style.textShadow = `0 0 ${px * 0.12}px #${t.outline}, 0 0 ${px * 0.3}px #${t.outline}, 0 0 ${px * 0.5}px #${t.outline}`;
    let op = 1, sc = 1, dx = 0, dy = 0, blur = 0, ls = 0;
    const fadeIO = (i, o) => Math.min(clamp(ms / i, 0, 1), clamp((dur - local) * 1000 / o, 0, 1));
    switch (t.anim) {
      case 'fade': op = fadeIO(300, 300); break;
      case 'pop': op = fadeIO(150, 150); sc = 0.6 + 0.4 * clamp(ms / 180, 0, 1); break;
      case 'bounce': op = fadeIO(80, 150); sc = ms < 150 ? 0.3 + 0.9 * ms / 150 : ms < 260 ? 1.2 - 0.26 * (ms - 150) / 110 : ms < 340 ? 0.94 + 0.06 * (ms - 260) / 80 : 1; break;
      case 'slide': op = fadeIO(250, 250); dy = (1 - clamp(ms / 350, 0, 1)) * H * 0.04; break;
      case 'drop': op = fadeIO(120, 250); dy = -(1 - clamp(ms / 280, 0, 1)) * H * 0.12; break;
      case 'zoom': op = fadeIO(1, 200); { const k = clamp(ms / 320, 0, 1); sc = 1.9 - 0.9 * (1 - Math.pow(1 - k, 3)); } break;
      case 'blur': op = fadeIO(150, 250); blur = 18 * (1 - clamp(ms / 420, 0, 1)); break;
      case 'flicker': op = ms < 40 ? ms / 40 : ms < 80 ? 1 : ms < 120 ? 0.25 : ms < 160 ? 1 : ms < 320 ? 1 : ms < 360 ? 0.45 : 1; op = Math.min(op, fadeIO(1, 200)); break;
      case 'wide': op = fadeIO(250, 250); ls = (t.size * H / 1080 * 0.18) * clamp(local / dur, 0, 1); break; // en píxeles del vídeo, como \fsp del MP4
      case 'typewriter': { const chars = [...String(t.text)]; const step = Math.min(0.07, (dur * 0.6) / Math.max(1, chars.length)); const n = clamp(Math.floor(local / step) + 1, 0, chars.length); text = null; el.innerHTML = esc(chars.slice(0, n).join('')) + `<span style="opacity:0">${esc(chars.slice(n).join(''))}</span>`; break; }
      case 'shake': { const i = Math.floor(local / 0.07); const amp = Math.max(2, t.size * H / 1080 * 0.045); dx = Math.round(Math.sin(i * 2.3) * amp); dy = Math.round(Math.cos(i * 1.7) * amp); break; }
    }
    if (text != null) el.textContent = text;
    const k = stageH / H;
    el.style.opacity = op;
    el.style.transform = `translate(${ax},-50%) translate(${dx * k}px, ${dy * k}px) scale(${sc})`;
    if (blur) el.style.filter = `blur(${blur * k}px)`;
    if (ls) el.style.letterSpacing = ls * k + 'px';
    if (src) el.onmousedown = (e) => startDragText(e, src, el);
    layer.append(el);
  });
}
// Vídeos encima (facecam, reacción): elementos <video> fijos en su capa, sincronizados con el cursor y sin sonido
// (su sonido es un clip de audio aparte, que snapshot mantiene alineado: syncPipAudio).
const pipEls = new Map();
// libass toma el tamaño de letra como la altura total de la fuente (ascenso + descenso); CSS, como el «em».
// En Arial eso es 1,117: sin corregirlo, la vista previa salía un 10 % más grande que el MP4.
// Textos con emoji → imagen PNG dibujada aquí (el navegador pinta los emojis en color; libass no).
// Mismo tamaño, contorno, caja y reparto de líneas que el texto normal del MP4.
const EMOJI = /\p{Extended_Pictographic}/u;
const hexA = (hex, a) => { const h = String(hex || '000000').replace('#', ''); return `rgba(${parseInt(h.slice(0, 2), 16)},${parseInt(h.slice(2, 4), 16)},${parseInt(h.slice(4, 6), 16)},${a})`; };
function textToPng(t, W, H) {
  const size = Math.round((t.size || 72) * H / 1080), fk = fontK(t.font), box = t.box && t.box !== 'none';
  const bord = t.bordPx || (box ? Math.max(6, Math.round(size * 0.22)) : Math.max(2, Math.round(size * 0.05)));
  const cv = document.createElement('canvas'), cx = cv.getContext('2d');
  const font = `${t.italic ? 'italic ' : ''}${t.bold === false || t.italic ? 400 : 700} ${size * fk}px '${t.font || 'Arial'}', Arial, 'Segoe UI Emoji', sans-serif`;
  cx.font = font;
  const maxW = t.maxW || W - 80, lines = [];
  for (const para of String(t.text ?? '').split('\n')) {
    const words = para.split(/\s+/).filter(Boolean), total = cx.measureText(words.join(' ')).width;
    if (t.wrap || total <= maxW || words.length < 2) { lines.push(words.join(' ')); continue; }
    const target = total / Math.ceil(total / maxW); let cur = '';
    for (const w of words) { const nx = cur ? cur + ' ' + w : w; if (cur && cx.measureText(nx).width > target * 1.08) { lines.push(cur); cur = w; } else cur = nx; }
    if (cur) lines.push(cur);
  }
  let wordN = 0;
  const lw = lines.map((l) => cx.measureText(l).width), pad = bord * 2 + (t.glow ? Math.round(size * 0.3) : 0);
  cv.width = Math.ceil(Math.max(...lw, 1) + pad * 2); cv.height = Math.ceil(lines.length * size + pad * 2);
  cx.font = font; cx.textBaseline = 'middle'; cx.lineJoin = 'round';
  const al = t.align === 'left' ? 'left' : t.align === 'right' ? 'right' : 'center'; cx.textAlign = al;
  const ax = al === 'left' ? pad : al === 'right' ? cv.width - pad : cv.width / 2;
  lines.forEach((l, i) => {
    const y = pad + size * (i + 0.5);
    if (box) { cx.fillStyle = t.boxFill || '#' + t.box; const x0 = al === 'left' ? ax : al === 'right' ? ax - lw[i] : ax - lw[i] / 2; cx.fillRect(x0 - bord, y - size / 2 - bord / 2, lw[i] + bord * 2, size + bord); }
    else {
      if (t.glow) { cx.save(); cx.shadowColor = '#' + (t.outline || '000000'); cx.shadowBlur = size * 0.3; cx.fillStyle = '#' + (t.outline || '000000'); cx.fillText(l, ax, y); cx.restore(); }
      cx.strokeStyle = '#' + (t.outline || '000000'); cx.lineWidth = bord * 2; cx.strokeText(l, ax, y);
    }
    if (t.hiWord == null) { cx.fillStyle = '#' + (t.color || 'ffffff'); cx.fillText(l, ax, y); return; }
    // «Resaltar palabra»: se pinta palabra a palabra, la que se dice en el color de resalte
    const ws = l.split(' ').filter(Boolean); let xx = al === 'left' ? ax : al === 'right' ? ax - lw[i] : ax - lw[i] / 2;
    cx.save(); cx.textAlign = 'left';
    ws.forEach((w) => { cx.fillStyle = '#' + (wordN === t.hiWord ? (t.hiColor || 'ffd400') : (t.color || 'ffffff')); cx.fillText(w, xx, y); xx += cx.measureText(w + ' ').width; wordN++; });
    cx.restore();
  });
  const wf = cv.width / W, x = t.x ?? 0.5;
  return { png: cv.toDataURL('image/png'), pngW: wf, textH: lines.length * size, pngX: al === 'left' ? x + wf / 2 - pad / W : al === 'right' ? x - wf / 2 + pad / W : x };
}
function bakeEmojiTexts(p) {
  const W = (p.settings || state.settings).width, H = (p.settings || state.settings).height;
  p.texts = (p.texts || []).map((t) => (!t.img && !t.hidden && EMOJI.test(t.text || '') ? { ...t, ...textToPng(t, W, H) } : t));
  // subtítulos con emoji (estilo normal): igual, como imagen con el estilo de los subtítulos
  const cp = p.captions;
  if (cp && cp.burn && cp.items && cp.items.some((c) => EMOJI.test(c.text || ''))) {
    const pal = (cp.style || {}).mode === 'palabra';
    const s = { font: 'Arial', size: Math.round(H * 0.052), color: 'FFFFFF', outline: '000000', outlineW: Math.max(2, Math.round(H / 360)), pos: 'abajo', margin: Math.round(H * 0.06), ...(cp.style || {}) };
    const keep = [];
    for (const c of cp.items) {
      if (!EMOJI.test(c.text || '')) { keep.push(c); continue; }
      const t = { text: s.upper ? String(c.text).toUpperCase() : c.text, size: s.size * 1080 / H, font: s.font === 'Arial' ? undefined : s.font, color: s.color, outline: s.outline, bordPx: s.box ? Math.max(s.outlineW, Math.round(s.size * 0.18)) : s.outlineW, wrap: true, box: s.box ? s.outline : undefined, boxFill: s.box ? hexA(s.outline, 0.67) : undefined, bold: s.bold === 0 ? false : undefined };
      t.wrap = false; t.maxW = W - 160; // parte las líneas como libass (márgenes de 80 px)
      const place = (r) => (s.pos === 'centro' ? H / 2 : s.pos === 'arriba' ? s.margin + r.textH / 2 : H - s.margin - r.textH / 2) / H;
      if (!pal) { const r = textToPng(t, W, H); p.texts.push({ id: 'cap' + keep.length + '_' + c.start, text: c.text, start: c.start, end: c.end, x: 0.5, y: place(r), ...r }); continue; }
      // palabra a palabra, con los mismos tiempos que el .ass (subtitles.js: wordTimes)
      const ws = String(c.text || '').split(/\s+/).filter(Boolean), tot = ws.reduce((a, w) => a + w.length + 1, 0) || 1;
      let tt = c.start; const wt = ws.map((w, i) => { const st = c.words && c.words.length === ws.length ? Math.max(c.start, c.words[i].s) : tt; tt += (c.end - c.start) * (w.length + 1) / tot; return st; });
      ws.forEach((w, i) => {
        const a = i === 0 ? c.start : wt[i], b = i < ws.length - 1 ? wt[i + 1] : c.end; if (b - a < 0.01) return;
        const r = textToPng({ ...t, hiWord: i, hiColor: s.highlight || 'FFD400' }, W, H);
        p.texts.push({ id: 'cap' + c.start + '_' + i, text: c.text, start: a, end: b, x: 0.5, y: place(r), ...r });
      });
    }
    p.captions = { ...cp, items: keep };
  }
  return p;
}
const fontKCache = {};
function fontK(f) {
  f = f || 'Arial'; if (fontKCache[f]) return fontKCache[f];
  const cx = document.createElement('canvas').getContext('2d'); cx.font = `700 100px '${f}', Arial`;
  const m = cx.measureText('Hg'), h = (m.fontBoundingBoxAscent || 0) + (m.fontBoundingBoxDescent || 0);
  return (fontKCache[f] = h > 60 && h < 200 ? Math.min(1, 100 / h) : 0.9);
}
function renderPip() {
  const layer = $('#pipLayer'); if (!layer) return;
  const st = $('#stage'), list = (state.texts || []).filter((t) => t.img && (state.media[t.img] || {}).kind === 'video' && !t.hidden);
  const ids = new Set(list.map((t) => t.id));
  for (const [id, v] of pipEls) if (!ids.has(id)) { v.pause(); v._cv?.remove(); v.remove(); pipEls.delete(id); }
  for (const t of list) {
    const m = state.media[t.img] || {};
    let v = pipEls.get(t.id);
    if (!v) { v = document.createElement('video'); v.className = 'img-item pip'; v.muted = true; v.playsInline = true; v.preload = 'auto'; layer.append(v); pipEls.set(t.id, v); }
    if (v.dataset.src !== m.url) { v.src = m.url || ''; v.dataset.src = m.url || ''; }
    const on = playT >= t.start && playT <= t.end;
    v.style.display = on ? '' : 'none';
    v.classList.toggle('sel', t.id === selText);
    v.style.width = (st.clientWidth * (t.w ?? 0.35)) + 'px'; v.style.left = ((t.x ?? 0.5) * 100) + '%'; v.style.top = ((t.y ?? 0.5) * 100) + '%';
    const fd = Math.min(0.3, (t.end - t.start) / 3), fin = t.start > 0.05 ? clamp((playT - t.start) / fd, 0, 1) : 1, fout = t.end < videoDur() - 0.05 ? clamp((t.end - playT) / fd, 0, 1) : 1;
    v.style.opacity = String((t.opacity ?? 1) * Math.min(fin, fout));
    v.onmousedown = (e) => startDragText(e, t, v);
    if (!on) { if (!v.paused) v.pause(); continue; }
    const want = (t.in || 0) + (playT - t.start);
    if (Math.abs(v.currentTime - want) > (playing ? 0.3 : 0.04)) v.currentTime = want;
    if (playing && v.paused) v.play().catch(() => {}); else if (!playing && !v.paused) v.pause();
    keyPip(t, v);
  }
}
// Pantalla verde en la vista previa: se dibuja el vídeo en un lienzo y se vuelve transparente lo que se parece al
// color clave, con la misma cuenta que colorkey de ffmpeg (distancia RGB normalizada; 0,32 umbral, 0,12 degradado).
function keyPip(t, v) {
  if (!t.key) { if (v._cv) { v._cv.remove(); v._cv = null; v.style.visibility = ''; } return; }
  let cv = v._cv; if (!cv) { cv = v._cv = document.createElement('canvas'); cv.className = 'img-item pip-key'; v.after(cv); cv.onmousedown = v.onmousedown; }
  v.style.visibility = 'hidden';
  Object.assign(cv.style, { left: v.style.left, top: v.style.top, width: v.style.width, opacity: v.style.opacity, display: v.style.display });
  cv.classList.toggle('sel', v.classList.contains('sel'));
  if (v.style.display === 'none' || !v.videoWidth) return;
  const w = Math.min(640, Math.round(parseFloat(v.style.width) || 320)), h = Math.round(w * v.videoHeight / v.videoWidth);
  if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
  const cx = cv.getContext('2d', { willReadFrequently: true }); cx.drawImage(v, 0, 0, w, h);
  const img = cx.getImageData(0, 0, w, h), d = img.data, kr = parseInt(t.key.slice(0, 2), 16), kg = parseInt(t.key.slice(2, 4), 16), kb = parseInt(t.key.slice(4, 6), 16);
  const norm = 1 / (255 * 255 * 3);
  for (let i = 0; i < d.length; i += 4) {
    const dr = d[i] - kr, dg = d[i + 1] - kg, db = d[i + 2] - kb, diff = Math.sqrt((dr * dr + dg * dg + db * db) * norm);
    if (diff < 0.44) d[i + 3] = diff <= 0.32 ? 0 : Math.round((diff - 0.32) / 0.12 * 255);
  }
  cx.putImageData(img, 0, 0);
}
function addPipVideo(info, start, inPt, len, muted) {
  state.texts = state.texts || [];
  const t = { id: uid(), img: info.path, text: '', in: inPt, start, end: start + len, x: 0.78, y: 0.76, w: 0.36, opacity: 1 };
  if (info.hasAudio && !muted) { const lane = freeLaneAt(start, len); const a = { id: uid(), mediaId: info.path, in: inPt, out: inPt + len, start, volume: 1, fadeIn: 0, fadeOut: 0, role: 'voice' }; state.audioLanes[lane].push(a); t.audioId = a.id; }
  state.texts.push(t); renderMedia(); selectText(t.id); renderHeads(); renderTracks(); snapshot(); seek(start + 0.05);
  return t;
}
// Clip de la pista principal → encima, en pequeño (tu cámara sobre otro vídeo). Sale de la pista sin dejar hueco y
// se coloca donde estaba; si era el último, desde el principio (encima del resto).
function clipToOverlay(c) {
  const it = videoLayout().items.find((x) => x.c.id === c.id), m = state.media[c.mediaId];
  if (!it || !m || m.kind !== 'video') return;
  if (state.video.length < 2) { toast('Pon antes el vídeo principal: este irá encima de él.'); return; }
  const last = it.start + it.d >= videoDur() - 0.01, len = c.out - c.in;
  rippleCut(it.start, it.start + it.d);
  const start = last ? 0 : it.start;
  addPipVideo(m, start, c.in, Math.max(0.5, Math.min(len, Math.max(0.5, videoDur() - start))), c.muted);
  renderAll();
  toast('Puesto encima, en pequeño. Arrástralo en el visor para moverlo; en el panel cambias su tamaño.');
}
function syncPipAudio() {
  for (const t of state.texts || []) {
    if (!t.audioId) continue;
    const c = state.audioLanes.flat().find((x) => x.id === t.audioId); if (!c) { delete t.audioId; continue; }
    c.start = t.start; c.in = t.in || 0; c.out = c.in + (t.end - t.start);
  }
}
function startDragText(e, t, el) {
  e.preventDefault(); e.stopPropagation(); selectText(t.id);
  const tab = $('.tabs button[data-tab=text]'); if (tab && !tab.classList.contains('active')) tab.click();
  const stage = $('#stage').getBoundingClientRect();
  const move = (ev) => { t.x = clamp((ev.clientX - stage.left) / stage.width, 0, 1); t.y = clamp((ev.clientY - stage.top) / stage.height, 0, 1); renderTextLayer(); };
  const up = () => { document.removeEventListener('mousemove', move); document.removeEventListener('mouseup', up); snapshot(); };
  document.addEventListener('mousemove', move); document.addEventListener('mouseup', up);
}

// ---------- Subtítulos ----------
function initSubsPanel() {
  $('#btnTranscribe').onclick = runTranscribe;
  $('#btnFillers').onclick = removeFillers;
  $('#btnTranscript').onclick = runTranscript;
  $$('#styleModePick button').forEach((b) => b.addEventListener('click', () => { $$('#styleModePick button').forEach((x) => x.classList.toggle('on', x === b)); $('#styleMode').value = b.dataset.v; if (b.dataset.v === 'palabra' && !$('#styleUpper').dataset.touched) $('#styleUpper').checked = true; captureStyle(); renderCaptionOverlay(); snapshot(); }));
  $('#styleUpper').addEventListener('change', (e) => { if (e.isTrusted) $('#styleUpper').dataset.touched = '1'; });
  const sizeWord = () => { const v = +$('#styleSize').value; $('#styleSizeV').textContent = v < 44 ? 'Pequeño' : v < 66 ? 'Normal' : v < 92 ? 'Grande' : 'Muy grande'; };
  $('#styleSize').addEventListener('input', sizeWord); sizeWord();
  ['styleSize', 'stylePos', 'styleColor', 'styleOutline', 'styleBox', 'subBurn', 'styleUpper', 'styleHi'].forEach((id) => {
    $('#' + id).addEventListener('input', () => { captureStyle(); setPlayhead(); });
    $('#' + id).addEventListener('change', () => { captureStyle(); setPlayhead(); snapshot(); });
  });
}
function refreshSubSources() {
  const sel = $('#subSource'); if (!sel) return;
  const voices = [];
  state.audioLanes.flat().forEach((c) => { const m = state.media[c.mediaId]; if (m) voices.push({ id: c.mediaId, name: m.name, voice: roleOf(c) === 'voice' }); });
  state.video.forEach((c) => { if (c.audioOverride && state.media[c.audioOverride]) voices.push({ id: c.audioOverride, name: state.media[c.audioOverride].name, voice: true }); const m = state.media[c.mediaId]; if (m && m.hasAudio) voices.push({ id: c.mediaId, name: m.name + ' (vídeo)' }); });
  voices.sort((a, b) => (b.voice ? 1 : 0) - (a.voice ? 1 : 0));
  const seen = new Set(); sel.innerHTML = '';
  if (state.video.length) { const o = document.createElement('option'); o.value = '__mix__'; o.textContent = 'Todo el vídeo (recomendado)'; sel.append(o); }
  for (const v of voices) { if (seen.has(v.id)) continue; seen.add(v.id); const o = document.createElement('option'); o.value = v.id; o.textContent = v.name; sel.append(o); }
  $('#btnTranscribe').disabled = !voices.length; $('#btnTranscript').disabled = !voices.length;
  $('#subNote').textContent = voices.length ? 'La IA trabaja en tu PC; tarda más o menos lo que dura el audio.' : 'Añade un vídeo o una pista con voz para transcribir.';
  aiGate('subs', 'whisper', 'Los subtítulos automáticos usan una IA gratis que funciona en tu PC (la primera vez que generes descarga su modelo, ≈ 500 MB). Se instala una vez:', '#btnTranscribe');
}
// Aviso «falta un componente» dentro de un panel de IA, con botón para instalarlo
async function aiGate(panel, comp, text, btnSel) {
  if (!SYS) { try { SYS = await caplis.systemCheck(); } catch { return; } }
  const host = $(`[data-panel=${panel}]`); let box = $('.ai-gate', host);
  const ok = !!SYS[comp];
  if (ok) { box?.remove(); return; }
  if (btnSel) $(btnSel).disabled = true;
  if (!box) { box = document.createElement('div'); box.className = 'ai-gate'; (panel === 'tts' ? $('#ttsTitle') : $('.panel-head', host)).after(box); }
  const need = COMPONENTS.find((c) => c.id === comp), dep = need && need.dep && !SYS[need.dep] ? COMPONENTS.find((c) => c.id === need.dep) : null;
  const steps = dep ? `<ol class="ai-steps"><li><b>Python</b> ${esc(dep.size || '')}</li><li><b>${esc(need.name)}</b> ${esc(need.size || '')}</li></ol>` : (need && need.size ? `<p class="muted small">${esc(need.size)}</p>` : '');
  box.innerHTML = `<b>${esc(need ? need.name : comp)}</b><p>${esc(text)}</p>${steps}<p class="muted small">Gratis. Necesita internet solo mientras se instala; no hay que reiniciar.</p><button class="primary small">${dep ? 'Instalar ' + esc(dep.name) + ' (paso 1 de 2)' : 'Instalar ahora'}</button>`;
  if (panel === 'subs') { const n = $('#subNote'); if (!/^Añade/.test(n.textContent)) n.textContent = '«Generar subtítulos» se activa cuando termines de instalar la IA (arriba).'; else n.textContent += ' Y antes instala la IA (arriba).'; }
  $('button', box).onclick = async () => { await installComponent(dep ? dep.id : comp); aiGate(panel, comp, text, btnSel); if (SYS[comp] && btnSel) $(btnSel).disabled = false; if (panel === 'subs') refreshSubSources(); };
}
function captureStyle() {
  if (!(state.captions && state.captions.items && state.captions.items.length) && !subsEmptyNote && $('#subStyle') && !$('#subStyle').classList.contains('hidden')) { capSampleUntil = Date.now() + 3000; clearTimeout(capSampleT); capSampleT = setTimeout(() => setPlayhead(), 3100); }
  state.captions = state.captions || { items: [], style: {}, burn: true };
  state.captions.style = {
    size: Math.round((+$('#styleSize').value) * state.settings.height / 1080) || 56,
    outlineW: Math.max(2, Math.round(state.settings.height / 360)),
    pos: $('#stylePos').value, color: $('#styleColor').value.replace('#', ''), outline: $('#styleOutline').value.replace('#', ''), box: $('#styleBox').checked ? 1 : 0,
    mode: $('#styleMode').value === 'palabra' ? 'palabra' : undefined, upper: $('#styleUpper').checked || undefined,
    highlight: $('#styleMode').value === 'palabra' ? $('#styleHi').value.replace('#', '') : undefined,
  };
  state.captions.burn = $('#subBurn').checked;
  $('#styleHiWrap').classList.toggle('hidden', $('#styleMode').value !== 'palabra');
}
// Una palabra suelta pegada a la frase anterior («fría.») se une a ella: se lee mejor.
function mergeOrphans(segs) {
  const out = [];
  for (const sg of segs) {
    const prev = out[out.length - 1];
    const words = String(sg.text || '').trim().split(/\s+/).filter(Boolean).length;
    if (prev && words <= 1 && sg.start - prev.end < 0.25 && String(prev.text).length < 60) { prev.text = (prev.text.trim() + ' ' + sg.text.trim()); prev.end = sg.end; if (prev.words && sg.words) prev.words = prev.words.concat(sg.words); }
    else out.push({ ...sg });
  }
  return out;
}
async function runTranscribe() {
  if (!(await caplis.subsAvailable())) { toast('Los subtítulos automáticos no están instalados: instálalos con el botón de arriba.', { err: true }); return; }
  const mix = $('#subSource').value === '__mix__';
  const m = state.media[$('#subSource').value]; if (!m && !mix) return;
  try {
    showJob('Transcribiendo con IA local…', true);
    const maxchars = state.settings.height > state.settings.width ? 24 : state.settings.height === state.settings.width ? 30 : 42; // en vertical, líneas cortas
    const res = await caplis.transcribe(mix ? { project: exportProject(), model: $('#subModel').value, lang: $('#subLang').value, maxchars } : { file: m.path, model: $('#subModel').value, lang: $('#subLang').value, maxchars });
    hideJob();
    state.captions = state.captions || {};
    state.captions.items = mergeOrphans(res.segments || []);
    subsEmptyNote = !state.captions.items.length; subsEmptyWhy = '';
    // ¿sin sonido, o con sonido que no es voz (música, pitidos)? se dice en la nota
    const one = !m && state.video.length === 1 ? state.video[0] : null, sm = m || (one && state.media[one.mediaId]); // con la mezcla, solo si hay un único clip
    if (subsEmptyNote && sm) {
      if (!sm.hasAudio || (one && one.muted)) subsEmptyWhy = 'mudo';
      else try { const a0 = one ? one.in : 0, a1 = one ? one.out : sm.duration; const sil = await caplis.silences({ file: sm.path, from: a0, to: a1, noise: -45, min: 0.3 }); subsEmptyWhy = sil.reduce((a, x) => a + (Math.min(x.e, a1) - Math.max(x.s, a0)), 0) > 0.9 * (a1 - a0) ? 'mudo' : 'sonido'; } catch {}
    }
  if (subsEmptyNote) setTimeout(() => { const n = $('#subList .err-note'); if (n) n.scrollIntoView({ block: 'center', behavior: 'smooth' }); }, 80);
    captureStyle();
    $('#subStyle').classList.remove('hidden');
    renderSubList(); renderAll(); snapshot();
    toast(state.captions.items.length ? `${state.captions.items.length} subtítulos listos: ya se ven en el vídeo. Corrige el texto en la lista de abajo; saldrán en el MP4.` : 'No he oído ninguna frase. ¿Hay alguien hablando en el vídeo? Abajo tienes ideas para volver a probar.', state.captions.items.length ? {} : { err: true });
  } catch (e) { hideJob(); if (/Cancelado/.test(e.message)) toast('Subtítulos cancelados.'); else toast('No se pudieron hacer los subtítulos: ' + cleanErr(e), { err: true }); }
}
// Muletillas: sonidos de duda sin significado. «e» sola o «este» no entran (son palabras de verdad).
const FILLER = /^(e+h+m*|e+m+|e{2,}|m{2,}h*|h+m+|u+h+m*|u+m+|a+h{2,})$/;
const fillerWord = (w) => FILLER.test(String(w || '').toLowerCase().replace(/[^a-záéíóúüñ]/g, ''));
async function removeFillers() {
  if (!state.video.length) { toast('Primero pon algún vídeo en la línea de tiempo.'); return; }
  if (!(await caplis.subsAvailable())) { toast('Para esto hacen falta los subtítulos automáticos: instálalos en Tu equipo (pantalla de inicio).', { err: true }); return; }
  let words = [];
  try {
    showJob('Buscando «eh», «em» en todo el audio', true, true);
    const res = await caplis.transcribe({ project: exportProject(), model: $('#subModel').value, lang: $('#subLang').value, maxchars: 42, prompt: 'Eh... em, mmm, bueno, eh, o sea, em... vale.' });
    hideJob();
    for (const sg of res.segments || []) for (const w of sg.words || []) words.push(w);
  } catch (e) { hideJob(); toast(/Cancelado/.test(e.message) ? 'Cancelado.' : 'No se ha podido escuchar el audio: ' + cleanErr(e), /Cancelado/.test(e.message) ? {} : { err: true }); return; }
  const ranges = [];
  words.forEach((w, i) => {
    if (!fillerWord(w.w)) return;
    // se lleva también la pausa de duda que la rodea (si es corta), dejando un respiro mínimo
    const pe = i ? words[i - 1].e : 0, ns = i < words.length - 1 ? words[i + 1].s : Infinity;
    const a = w.s - pe < 0.4 ? pe + 0.04 : w.s - 0.04, b = ns - w.e < 0.6 ? ns - 0.04 : w.e + 0.1;
    if (b - a < 0.08) return;
    const last = ranges[ranges.length - 1];
    if (last && a <= last[1] + 0.05) last[1] = b; else ranges.push([a, b]);
  });
  if (!ranges.length) { toast('No he oído muletillas («eh», «em»…). ¡Hablas limpio!'); return; }
  // quitarlas también del texto de los subtítulos que ya hubiera
  if (state.captions && state.captions.items) state.captions.items = state.captions.items.map((c) => {
    const ws = String(c.text).split(/\s+/), keep = ws.map((x) => !fillerWord(x));
    if (keep.every(Boolean)) return c;
    const text = ws.filter((_, i) => keep[i]).join(' ').replace(/^[,.\s]+/, '');
    return { ...c, text: text.charAt(0).toUpperCase() + text.slice(1), words: c.words && c.words.length === ws.length ? c.words.filter((_, i) => keep[i]) : c.words };
  }).filter((c) => String(c.text).trim());
  let total = 0;
  for (const [a, b] of ranges.reverse()) total += rippleCut(a, b) || 0;
  renderAll(); renderSubList(); setPlayhead(); snapshot();
  toast(`${ranges.length} muletilla${ranges.length === 1 ? '' : 's'} fuera (${total.toFixed(1).replace('.', ',')} s). Ctrl+Z para deshacer.`);
}
async function runTranscript() {
  if (!(await caplis.subsAvailable())) { toast('faster-whisper no está instalado. Ejecuta: pip install faster-whisper', { err: true }); return; }
  let items = state.captions && state.captions.items;
  const m = state.media[$('#subSource').value];
  try {
    if (!items || !items.length) {
      if (!m) return;
      showJob('Transcribiendo a texto…', false);
      items = (await caplis.transcribe({ file: m.path, model: $('#subModel').value, lang: $('#subLang').value })).segments || [];
      hideJob();
    }
    const text = items.map((s) => s.text.trim()).join(' ').replace(/\s+/g, ' ').trim();
    try { await navigator.clipboard.writeText(text); } catch {}
    const r = await caplis.saveText(text, (state.name || 'transcripcion').slice(0, 40), items.map((s) => ({ start: s.start, end: s.end, text: s.text.trim() })));
    if (r && r.path) toast('Texto guardado y copiado al portapapeles.', { link: r.path });
    else toast('Texto copiado al portapapeles (' + text.length + ' caracteres).');
  } catch (e) { hideJob(); if (/Cancelado/.test(e.message)) toast('Subtítulos cancelados.'); else toast('No se pudieron hacer los subtítulos: ' + cleanErr(e), { err: true }); }
}
var subsEmptyNote = false, subsEmptyWhy = ''; // var: showHome() puede llamarse antes de llegar aquí
function renderSubList() {
  const box = $('#subList'); if (!box) return; const items = (state.captions && state.captions.items) || [];
  box.innerHTML = '';
  // si la última vez no salió ninguna frase, decirlo aquí (el aviso flotante se va solo y se pierde)
  if (!items.length && subsEmptyNote) {
    box.innerHTML = `<div class="target err-note"><b>No he oído ninguna frase.</b> ${subsEmptyWhy === 'mudo' ? 'Este archivo está en silencio (no tiene sonido). ' : subsEmptyWhy === 'sonido' ? 'El archivo tiene sonido, pero no parece una voz (¿música, pitidos o ruido?). ' : ''}Comprueba que el vídeo tiene a alguien hablando (y que no está en silencio). Si habla en otro idioma, elige <i>Detectar</i> en Idioma; si se oye mal, prueba <i>Precisión: Alta</i> y vuelve a pulsar <i>Generar subtítulos</i>. Si el vídeo no tiene voz, puedes ponerle una con <a data-goto="tts">Narrar</a> o escribir títulos en <a data-goto="text">Texto</a>.</div>`;
    $$('[data-goto]', box).forEach((a) => a.onclick = () => openTab(a.dataset.goto));
    return;
  }
  items.forEach((c, i) => {
    const row = document.createElement('div'); row.className = 'sub-row'; row.dataset.i = i;
    row.innerHTML = `<span class="st" title="Ir aquí">${fmtShort(c.start)}</span><textarea rows="1">${esc(c.text)}</textarea><button class="cut-line" title="Quitar esta frase del vídeo (corta la imagen y la voz)">✂</button>`;
    $('.st', row).onclick = () => seek(c.start + 0.01);
    $('.cut-line', row).onclick = () => cutCaptionLine(i);
    const ta = $('textarea', row); ta.oninput = () => { c.text = ta.value; ta.style.height = 'auto'; ta.style.height = ta.scrollHeight + 'px'; renderCaptionOverlay(); };
    ta.onchange = () => { renderTracks(); snapshot(); }; // que el bloque de la línea de tiempo diga lo mismo
    // palabras que la IA no tiene claras (p. ej. «Ems»): se señalan para revisarlas
    const clean = (x) => String(x).replace(/^[¡¿"«(]+|[.,;:!?…"»)]+$/g, ''), toks = (x) => String(x).split(/\s+/).map((t) => clean(t).toLowerCase());
    const doubt = [...new Set((c.words || []).filter((w) => w.p != null && w.p < 0.45).map((w) => clean(w.w)).filter((w) => w && toks(c.text).includes(w.toLowerCase())))];
    if (doubt.length) {
      const d = document.createElement('div'); d.className = 'sub-doubt muted small'; d.title = 'La IA no está segura de haber oído bien estas palabras'; row.append(d);
      const upd = () => { const left = doubt.filter((w) => toks(ta.value).includes(w.toLowerCase())); if (!left.length) d.remove(); else d.textContent = 'Quizá mal oído: ' + left.map((w) => `«${w}»`).join(' ') + ' · pulsa el tiempo para escucharlo y corrige el texto si hace falta'; };
      upd(); ta.addEventListener('input', upd);
    }
    box.append(row);
  });
  requestAnimationFrame(() => $$('#subList textarea').forEach((ta) => { ta.style.height = ta.scrollHeight + 'px'; }));
  const n = items.length; $('#subCount').textContent = n + ' líneas'; $('#subCount').classList.toggle('hidden', !n);
}
let lastSubIdx = -1;
function highlightCurrentSub() {
  const caps = state.captions && state.captions.items; if (!caps || !caps.length) return;
  const i = caps.findIndex((c) => playT >= c.start && playT <= c.end);
  if (i === lastSubIdx) return;
  $$('#subList .sub-row.now').forEach((r) => r.classList.remove('now'));
  lastSubIdx = i; if (i < 0) return;
  const row = $(`#subList .sub-row[data-i="${i}"]`); if (!row) return;
  row.classList.add('now');
  if (playing && !$('[data-panel=subs]').classList.contains('hidden')) row.scrollIntoView({ block: 'nearest' });
}
// mismo reparto que lib/subtitles.js (wordTimes) para que la previa coincida con el MP4
function capWordTimes(c) {
  const ws = String(c.text || '').split(/\s+/).filter(Boolean);
  if (c.words && c.words.length === ws.length) return ws.map((w, i) => ({ w, s: Math.max(c.start, c.words[i].s) }));
  const tot = ws.reduce((a, w) => a + w.length + 1, 0) || 1; let t = c.start;
  return ws.map((w) => { const r = { w, s: t }; t += (c.end - c.start) * (w.length + 1) / tot; return r; });
}
let capSampleUntil = 0, capSampleT = null; // muestra «Así se verán…» al tocar el estilo sin subtítulos
function renderCaptionOverlay() {
  const ov = $('#capOverlay'), tx = $('#capText'); if (!ov) return;
  const caps = state.captions && state.captions.items;
  let c = caps && caps.find((x) => playT >= x.start && playT <= x.end);
  if (!c && !(caps && caps.length) && Date.now() < capSampleUntil) c = { text: 'Así se verán tus subtítulos', start: playT - 0.9, end: playT + 1.5 };
  const st = (state.captions && state.captions.style) || {};
  if (!c || (state.captions && state.captions.burn === false && false)) { tx.textContent = ''; return; }
  const up = (t) => (st.upper ? t.toUpperCase() : t);
  if (st.mode === 'palabra') {
    const wt = capWordTimes(c); let cur = 0; wt.forEach((x, i) => { if (playT >= x.s) cur = i; });
    tx.innerHTML = wt.map((x, i) => `<span class="${i === cur ? 'cap-hi' : ''}"${i === cur ? ` style="color:#${st.highlight || 'ffd400'}"` : ''}>${esc(up(x.w))}</span>`).join(' ');
  } else tx.textContent = up(c.text);
  ov.className = 'cap-overlay pos-' + (st.pos || 'abajo') + (st.box ? ' box' : '');
  const stageH = $('#stage').clientHeight || 400;
  // mismo sitio y caja que el MP4 (margen = 6 % del alto, caja con margen proporcional al tamaño)
  const SH_ = state.settings.height, sz = st.size || Math.round(SH_ * 0.052), sc = stageH / SH_, mg = (st.margin ?? Math.round(SH_ * 0.06)) * sc;
  ov.style.bottom = st.pos === 'abajo' || !st.pos ? mg + 'px' : ''; ov.style.top = st.pos === 'arriba' ? mg + 'px' : '';
  tx.style.fontSize = Math.max(10, sz * sc * fontK(st.font)) + 'px'; tx.style.lineHeight = (1 / fontK(st.font)).toFixed(3);
  tx.style.padding = st.box ? `0 ${Math.round(sz * 0.18 * sc)}px` : ''; tx.style.background = st.box ? hexA(st.outline || '000000', 0.67) : '';
  tx.style.color = '#' + (st.color || 'ffffff');
  tx.style.webkitTextStroke = Math.max(2, 2 * (st.outlineW || 3) * stageH / state.settings.height) + 'px #' + (st.outline || '000000');
}

// ---------- Efectos (panel) ----------
let hoverFx = null, hoverClip = null; // fx original (y su clip) mientras se prueba un look con el ratón: nunca se guarda
function renderFxPanel() {
  const box = $('#fxClipBox'); if (!box || !CAT) return;
  const c = state.sel && state.sel.kind === 'video' ? state.video.find((x) => x.id === state.sel.id) : null;
  if (!c) {
    box.innerHTML = `<div class="target">Selecciona un clip de vídeo para darle look, ajustes y movimiento.${state.video.length ? ' <a id="fxPickCur">Usar el clip del cursor</a>' : ''}</div>${state.video.length > 1 ? '<div class="section-title">Transiciones</div><button id="fxTransAll" class="ghost wide" title="Pone un fundido suave en cada unión entre clips">⇄ Fundido entre todos los clips</button><p class="muted small">Para otra (empuje, a negro…) o en una sola unión: pulsa el ⇄ entre dos clips en la línea de tiempo.</p>' : ''}`;
    if ($('#fxTransAll')) $('#fxTransAll').onclick = () => transitionsAll('fade');
    const a = $('#fxPickCur'); if (a) a.onclick = () => { const h = clipAt(playT) || (state.video[0] && { c: state.video[0] }); if (h) { select('video', h.c.id); renderFxPanel(); } };
  } else {
    const fx = c.fx || {};
    const m = state.media[c.mediaId] || {};
    const mt = fx.motion && (fx.motion.type || fx.motion) || 'none';
    const amt = (fx.motion && fx.motion.amount) ?? (CAT.motions[mt] && CAT.motions[mt].amount) ?? 0.15;
    box.innerHTML = `
      <div class="target ok"><span class="muted small">Cambias el clip:</span> ${esc(m.name || 'clip')} · ${fmtDur(clipDur(c))} <span class="muted small">(para todos: botones «… en todos los clips»)</span></div>
      ${state.video.length > 1 ? '<div class="section-title">Transiciones</div><button id="fxTransAll" class="ghost wide" title="Pone un fundido suave en cada unión entre clips. Para otra transición: pulsa el ⇄ de la unión en la línea de tiempo">⇄ Fundido entre todos los clips</button><p class="muted small">Para otra (empuje, a negro…) o en una sola unión: pulsa el ⇄ entre dos clips en la línea de tiempo.</p>' : ''}
      <div class="section-title">Luz y color</div>
      <button id="fxAutoLight" class="ghost wide" title="Mide la luz y el color de este clip y lo corrige si está oscuro, quemado o apagado">✨ Arreglar luz y color (automático)</button>
      ${Object.entries(CAT.adjust).map(([k, d]) => `<div class="row"><span>${esc(d.name)}</span><input type="range" data-adj="${k}" min="${d.min}" max="${d.max}" step="${d.step}" value="${fx[k] ?? d.def}"><span class="val" data-adjv="${k}">${fmtAdj(k, fx[k] ?? d.def)}</span></div>`).join('')}
      <div class="section-title">Look</div>
      <div class="look-grid">${Object.entries(CAT.looks).map(([k, v]) => `<button data-look="${k}" class="${(fx.look || 'none') === k ? 'on' : ''}"><span class="lk-sw lk-${k}" style="filter:${FX.cssFilter({ look: k }, 80) || 'none'};${m.thumb ? `background:url('${m.thumb}') center/cover` : ''}"></span>${esc(v)}</button>`).join('')}</div>
      <button id="fxAll" class="ghost small wide" style="margin-top:6px" title="Copia el look y la luz y color (no el movimiento) a todos los clips">Este look y esta luz en todos los clips</button>
      <div class="section-title">Movimiento</div>
      <select id="fxMotion" style="width:100%">${Object.entries(CAT.motions).map(([k, v]) => `<option value="${k}" ${k === mt ? 'selected' : ''}>${esc(v.name)}</option>`).join('')}</select>
      ${state.video.length > 1 ? '<button id="fxMotionAll" class="ghost small wide" style="margin-top:6px" title="Pone este mismo movimiento en todos los clips (útil con fotos)">Este movimiento en todos los clips</button>' : ''}
      <div class="row" style="margin-top:6px"><span>Intensidad</span><input type="range" id="fxAmt" min="0.02" max="0.5" step="0.01" value="${amt}"><span class="val" id="fxAmtV">${Math.round(amt * 100)}%</span></div>
      <div class="row"><span>Aparece de negro</span><input type="range" id="fxFin" min="0" max="2" step="0.1" value="${fx.fadeIn || 0}"><span class="val" id="fxFinV">${(fx.fadeIn || 0).toFixed(1).replace('.', ',')} s</span></div>
      <div class="row"><span>Se funde a negro</span><input type="range" id="fxFout" min="0" max="2" step="0.1" value="${fx.fadeOut || 0}"><span class="val" id="fxFoutV">${(fx.fadeOut || 0).toFixed(1).replace('.', ',')} s</span></div>
      <div class="row-actions"><button id="fxReset" class="ghost small" title="Quita look, luz y movimiento de este clip">Quitar efectos de este clip</button></div>`;
    const commit = () => { renderTracks(); setPlayhead(); snapshot(); renderInspector(); }; // el inspector resume los efectos del clip
    const setFx = (patch) => { const n = { ...(c.fx || {}), ...patch }; for (const k of Object.keys(n)) if (n[k] == null || (CAT.adjust[k] && n[k] === CAT.adjust[k].def) || (k === 'look' && n[k] === 'none') || (k === 'motion' && (n[k] === 'none' || n[k].type === 'none'))) delete n[k]; c.fx = Object.keys(n).length ? n : undefined; };
    $('#fxAutoLight').onclick = () => autoLightClips(sameSource(c));
    if ($('#fxTransAll')) $('#fxTransAll').onclick = () => transitionsAll('fade');
    $$('[data-look]', box).forEach((b) => b.onclick = () => { if (hoverClip) { hoverClip.fx = hoverFx; hoverClip = null; hoverFx = null; } setFx({ look: b.dataset.look }); commit(); renderFxPanel(); });
    // pasar el ratón por un look lo prueba en el visor sin aplicarlo
    $$('[data-look]', box).forEach((b) => {
      b.onmouseenter = () => { if (!hoverClip) { hoverClip = c; hoverFx = c.fx; } c.fx = { ...(hoverFx || {}), look: b.dataset.look }; setPlayhead(); };
      b.onmouseleave = () => { if (hoverClip) { hoverClip.fx = hoverFx; hoverClip = null; hoverFx = null; setPlayhead(); } };
    });
    $$('[data-adj]', box).forEach((r) => {
      r.oninput = () => { setFx({ [r.dataset.adj]: +r.value }); $(`[data-adjv="${r.dataset.adj}"]`, box).textContent = fmtAdj(r.dataset.adj, +r.value); setPlayhead(); };
      r.onchange = () => { commit(); };
      r.ondblclick = () => { setFx({ [r.dataset.adj]: null }); commit(); renderFxPanel(); };
    });
    const motion = () => { const t = $('#fxMotion').value; setFx({ motion: t === 'none' ? null : { type: t, amount: +$('#fxAmt').value } }); };
    $('#fxMotion').onchange = () => { const t = $('#fxMotion').value; if (CAT.motions[t] && CAT.motions[t].amount) $('#fxAmt').value = CAT.motions[t].amount; motion(); commit(); renderFxPanel(); seek(videoStart(c.id)); };
    $('#fxAmt').oninput = () => { $('#fxAmtV').textContent = Math.round(+$('#fxAmt').value * 100) + '%'; motion(); setPlayhead(); };
    $('#fxAmt').onchange = commit;
    $('#fxFin').oninput = () => { $('#fxFinV').textContent = (+$('#fxFin').value).toFixed(1).replace('.', ',') + ' s'; setFx({ fadeIn: +$('#fxFin').value || null }); setPlayhead(); };
    $('#fxFout').oninput = () => { $('#fxFoutV').textContent = (+$('#fxFout').value).toFixed(1).replace('.', ',') + ' s'; setFx({ fadeOut: +$('#fxFout').value || null }); setPlayhead(); };
    $('#fxFin').onchange = commit; $('#fxFout').onchange = commit;
    $('#fxAll').onclick = () => { const src = { ...(c.fx || {}) }; delete src.motion; delete src.fadeIn; delete src.fadeOut; state.video.forEach((x) => { if (x === c) return; const n = { ...(x.fx || {}) }; for (const k of ['look', ...Object.keys(CAT.adjust)]) delete n[k]; Object.assign(n, src); x.fx = Object.keys(n).length ? n : undefined; }); commit(); toast('Look y luz copiados a todos los clips. Ctrl+Z para deshacer.'); };
    $('#fxReset').onclick = () => { c.fx = undefined; commit(); renderFxPanel(); };
    if ($('#fxMotionAll')) $('#fxMotionAll').onclick = () => {
      const mo = c.fx && c.fx.motion ? structuredClone(c.fx.motion) : null;
      state.video.forEach((x) => { if (x === c) return; const n = { ...(x.fx || {}) }; if (mo) n.motion = structuredClone(mo); else delete n.motion; x.fx = Object.keys(n).length ? n : undefined; });
      commit(); const t = mo && (mo.type || mo); toast(`${t && CAT.motions[t] ? 'Movimiento «' + CAT.motions[t].name + '»' : 'Sin movimiento'} en los ${state.video.length} clips. Ctrl+Z para deshacer.`);
    };
  }
  // Impactos
  const grid = $('#fxImpacts');
  grid.innerHTML = Object.entries(CAT.impacts).map(([k, v]) => `<button data-imp="${k}" title="${esc(v.name)} · ${v.dur}s"><span class="imp-ic imp-${k === 'viñeta' ? 'vin' : k}"></span>${esc(v.name)}</button>`).join('');
  $$('[data-imp]', grid).forEach((b) => b.onclick = () => {
    const d = CAT.impacts[b.dataset.imp];
    const f = { id: uid(), type: b.dataset.imp, start: Math.round(playT * 100) / 100, dur: d.dur, intensity: d.intensity };
    state.fx.push(f); state.sel = { kind: 'fx', id: f.id }; renderAll(); snapshot(); renderFxPanel();
    const t0 = Math.max(0, f.start - 0.5); seek(t0); if (!playing) { play(); setTimeout(() => { if (playing && playT > f.start + f.dur + 0.4) pause(); }, (f.dur + 1.2) * 1000); }
  });
  const list = $('#fxList'); list.innerHTML = '';
  [...(state.fx || [])].sort((a, b) => a.start - b.start).forEach((f) => {
    const sel = state.sel && state.sel.kind === 'fx' && state.sel.id === f.id;
    const row = document.createElement('div'); row.className = 'fx-row' + (sel ? ' sel' : '');
    row.innerHTML = `<div class="fx-row-h"><span class="tr-txt">${esc(CAT.impacts[f.type] ? CAT.impacts[f.type].name : f.type)}</span><span class="tr-time">${fmt(f.start)}</span><button class="ghost small icon-only fx-del" title="Quitar">${icon('trash')}</button></div>
      ${sel ? `<div class="fx-row-b"><div class="row"><span>Inicio</span><input type="number" step="0.05" min="0" class="fxs" value="${f.start}"><span class="val">s</span></div>
      <div class="row"><span>Duración</span><input type="range" class="fxd" min="0.05" max="3" step="0.05" value="${f.dur}"><span class="val fxdv">${(+f.dur).toFixed(2).replace('.', ',')} s</span></div>
      <div class="row"><span>Intensidad</span><input type="range" class="fxi" min="0.05" max="1" step="0.05" value="${f.intensity}"><span class="val fxiv">${Math.round(f.intensity * 100)}%</span></div></div>` : ''}`;
    row.onclick = (e) => { if (e.target.closest('input,button')) return; state.sel = { kind: 'fx', id: f.id }; seek(Math.max(0, f.start - 0.3)); renderTracks(); renderFxPanel(); };
    $('.fx-del', row).onclick = () => { state.fx = state.fx.filter((x) => x !== f); renderAll(); snapshot(); renderFxPanel(); };
    if (sel) {
      $('.fxs', row).onchange = (e) => { f.start = Math.max(0, +e.target.value || 0); renderTracks(); snapshot(); renderFxPanel(); };
      $('.fxd', row).oninput = (e) => { f.dur = +e.target.value; $('.fxdv', row).textContent = f.dur.toFixed(2).replace('.', ',') + ' s'; renderTracks(); setPlayhead(); };
      $('.fxi', row).oninput = (e) => { f.intensity = +e.target.value; $('.fxiv', row).textContent = Math.round(f.intensity * 100) + '%'; setPlayhead(); };
      $('.fxd', row).onchange = () => snapshot(); $('.fxi', row).onchange = () => snapshot();
    }
    list.append(row);
  });
}
function fmtAdj(k, v) { if (k === 'hue') return Math.round(v) + '°'; if (k === 'contrast' || k === 'saturation') return Math.round(v * 100) + '%'; return (v > 0 && k !== 'vignette' && k !== 'blur' && k !== 'grain' && k !== 'sharpen' && k !== 'sepia' ? '+' : '') + Math.round(v * 100); }

// ---------- Versiones ----------
function updateVersionChip() {
  const el = $('#tbVersion'); if (!el) return;
  el.textContent = previewingVersion ? `viendo v${previewingVersion}` : (state.version ? 'v' + state.version : '');
  el.classList.toggle('hidden', !(state.version || previewingVersion) || !inEditor);
  el.classList.toggle('old', !!previewingVersion);
}
const ago = (ts) => { const s = (Date.now() - ts) / 1000; if (s < 60) return 'ahora'; if (s < 3600) return `hace ${Math.floor(s / 60)} min`; if (s < 86400) return `hace ${Math.floor(s / 3600)} h`; return new Date(ts).toLocaleDateString('es-ES', { day: 'numeric', month: 'short' }) + ' ' + new Date(ts).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' }); };
let currentSnapshot = null; // estado actual guardado mientras se ve una versión antigua
async function renderVersions() {
  const box = $('#verList'); if (!box) return;
  $('#verBadge').classList.add('hidden');
  if (!state.filePath) { box.innerHTML = '<p class="muted small">Aún no hay versiones. Pulsa «Guardar versión» (o Ctrl+S) para guardar un punto al que volver.</p>'; return; }
  const list = await caplis.versionsList(state.filePath);
  if (!list.length) { box.innerHTML = '<p class="muted small">Aún no hay versiones. Pulsa «Guardar versión» (o Ctrl+S) para guardar un punto al que volver.</p>'; return; }
  const cur = state.version || (list[0] && list[0].v);
  // ¿ha cambiado algo desde la versión actual? entonces también se puede volver a ella
  let changed = false;
  if (!previewingVersion) try { const pv = await caplis.versionsGet(state.filePath, cur), now = exportProjectState(), pick = (o) => JSON.stringify([o.video, o.texts, o.audioLanes, o.captions && o.captions.items, o.settings && [o.settings.width, o.settings.height]]); changed = pick(pv) !== pick(now); } catch {}
  box.innerHTML = '';
  for (const v of list) {
    const row = document.createElement('div');
    const isCur = v.v === cur && !previewingVersion, isView = v.v === previewingVersion;
    row.className = 'ver-row' + (isCur ? ' cur' : '') + (isView ? ' view' : '');
    const who = v.author === 'claude' ? '<span class="who claude">Claude</span>' : v.author === 'viralis' ? '<span class="who claude">Noctguion</span>' : '<span class="who">Tú</span>';
    row.innerHTML = `<div class="ver-h"><b>v${v.v}</b>${who}<span class="muted small">${ago(v.ts)}</span>${isCur ? (changed ? '<span class="chip">has cambiado cosas después</span>' : '<span class="chip ok">actual</span>') : ''}</div>
      <div class="ver-msg">${esc(v.message || '(sin descripción)')}</div>
      <div class="ver-a">${isCur ? (changed ? '<button class="ghost small vb-restore" title="Deshace todo lo que has cambiado desde que guardaste esta versión">Volver a esta</button>' : '') : `<button class="ghost small vb-view">${isView ? 'Viendo…' : 'Ver'}</button><button class="ghost small vb-restore">Volver a esta</button>`}</div>`;
    const bv = $('.vb-view', row); if (bv) bv.onclick = () => viewVersion(v.v);
    const br = $('.vb-restore', row); if (br) br.onclick = () => restoreVersion(v.v);
    box.append(row);
  }
}
async function viewVersion(v) {
  if (!state.filePath) return;
  if (!previewingVersion) { clearTimeout(autosaveT); await saveProject(true); currentSnapshot = { project: exportProjectState(), filePath: state.filePath }; }
  const p = await caplis.versionsGet(state.filePath, v);
  const fp = state.filePath;
  previewingVersion = v;
  loadProjectObject(p, fp, { keepView: true });
  state.version = currentSnapshot.project.version;
  $('#verPreviewTxt').textContent = `Viendo la versión ${v} (no se guarda nada)`;
  $('#verPreview').classList.remove('hidden'); updateVersionChip(); renderVersions();
}
function exitVersionPreview(silent) {
  if (!previewingVersion) return;
  previewingVersion = null; $('#verPreview').classList.add('hidden');
  if (!silent && currentSnapshot) loadProjectObject(currentSnapshot.project, currentSnapshot.filePath, { keepView: true });
  currentSnapshot = null; updateVersionChip(); renderVersions();
}
async function restoreVersion(v) {
  if (!state.filePath) return;
  const fp = state.filePath;
  if (!previewingVersion) { clearTimeout(autosaveT); await saveProject(true); }
  previewingVersion = null; currentSnapshot = null; $('#verPreview').classList.add('hidden');
  const r = await caplis.versionsRevert(fp, v);
  loadProjectObject(r.project, fp, { keepView: true });
  toast(`Versión ${v} restaurada (ahora es la v${r.entry.v}).`);
  renderVersions();
}
async function saveVersion() {
  if (previewingVersion) { toast('Estás viendo una versión antigua: pulsa «Volver a esta» o vuelve a la actual antes de guardar.'); return; }
  const msg = await askText('Guardar una versión (tu proyecto ya se guarda solo: esto deja un punto al que volver)', 'Nombre opcional, p. ej. «antes de cambiar la música»');
  if (msg == null) return;
  clearTimeout(autosaveT); const fp = await saveProject(true); if (!fp) return;
  const e = await caplis.versionsCommit(fp, exportProjectState(), msg || 'Versión guardada a mano');
  if (e) { state.version = e.v; await saveProject(true); updateVersionChip(); toast(e.unchanged ? 'Sin cambios desde la última versión.' : `Versión ${e.v} guardada${msg ? ` («${msg}»)` : ''}. Para volver a ella: pestaña Versiones → «Volver a esta».`); renderVersions(); }
}
// Pequeño diálogo de texto (sin prompt() del navegador).
function askText(title, placeholder, value = '', okLabel = 'Guardar') {
  return new Promise((resolve) => {
    const m = document.createElement('div'); m.className = 'modal';
    m.innerHTML = `<div class="modal-card"><h2>${esc(title)}</h2><input type="text" class="ask-in" style="width:100%" placeholder="${esc(placeholder || '')}" value="${esc(value || '')}"><div class="modal-actions"><button class="ghost ask-no">Cancelar</button><button class="primary ask-ok">${esc(okLabel)}</button></div></div>`;
    document.body.append(m);
    const done = (v) => { m.remove(); resolve(v); };
    const inp = $('.ask-in', m); setTimeout(() => { inp.focus(); inp.select(); }, 30);
    inp.onkeydown = (e) => { if (e.key === 'Enter') done(inp.value.trim()); if (e.key === 'Escape') done(null); };
    $('.ask-ok', m).onclick = () => done(inp.value.trim()); $('.ask-no', m).onclick = () => done(null);
  });
}

// Confirmación dentro de la app: el confirm() nativo de Windows puede quedar detrás de la ventana y parecer un cuelgue.
function askConfirm(title, text, okLabel = 'Aceptar', danger = false) {
  return new Promise((resolve) => {
    const m = document.createElement('div'); m.className = 'modal';
    m.innerHTML = `<div class="modal-card"><h2>${esc(title)}</h2>${text ? `<p class="muted" style="white-space:pre-line">${esc(text)}</p>` : ''}<div class="modal-actions"><button class="ghost ask-no">Cancelar</button><button class="primary ask-ok${danger ? ' danger' : ''}">${esc(okLabel)}</button></div></div>`;
    document.body.append(m);
    const done = (v) => { document.removeEventListener('keydown', key, true); m.remove(); if (prevFocus && prevFocus.focus && document.contains(prevFocus)) prevFocus.focus(); resolve(v); };
    const prevFocus = document.activeElement;
    // el diálogo se queda con el teclado: Supr, S o Espacio no deben tocar el editor de detrás
    const key = (e) => { if (e.key === 'Tab') return; e.stopPropagation(); if (e.key === 'Escape') done(false); else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (m.contains(document.activeElement)) document.activeElement.click(); } };
    document.addEventListener('keydown', key, true);
    m.onclick = (e) => { if (e.target === m) done(false); };
    $('.ask-ok', m).onclick = () => done(true); $('.ask-no', m).onclick = () => done(false);
    setTimeout(() => $('.ask-no', m).focus(), 30); // por defecto, lo seguro
  });
}

// ---------- Vistas: inicio / editor ----------
let inEditor = false;
function showHome() { subsEmptyNote = false;
  if (inEditor && autosaveT) { clearTimeout(autosaveT); if (state.video.length + state.audioLanes.flat().length) saveProject(true); }
  if (previewingVersion) exitVersionPreview();
  inEditor = false; pause(); updateVersionChip(); $('#tbHelp').classList.add('hidden'); // en el inicio ya está «? Ayuda»
  $('#home').classList.remove('hidden');
  $('#editor').classList.add('hidden'); $('#timelineArea').classList.add('hidden');
  $('#navHome').classList.add('active'); $('#navEditor').classList.add('hidden');
  $('#tbProject').textContent = ''; setSaved('');
  renderProjects();
}
// ---------- Recorrido de bienvenida (la primera vez que se entra al editor) ----------
const TOUR = [
  ['.tabs', 'Todo lo que añades está aquí', 'Música y sonidos, textos, subtítulos automáticos, tu voz, looks de color… Elige una pestaña y el panel se abre al lado.'],
  ['#timeline', 'Tu montaje', 'Pon el cursor donde quieras y pulsa <b>S</b> para cortar. Arrastra los bordes de un clip para recortarlo y el clip para moverlo. <b>Clic derecho</b> en un clip: más opciones.'],
  ['.right', 'Ajustes de lo que eliges', 'Haz clic en un clip y aquí cambias su volumen, velocidad o efectos, con herramientas rápidas como <b>Quitar silencios</b>.'],
  ['#btnExport', 'Cuando te guste', 'Pulsa <b>Descargar MP4</b> y elige formato. Todo se guarda solo mientras editas. <b>F1</b> abre la ayuda.'],
];
function startTour(i = 0) {
  $('#tourLayer')?.remove();
  const step = TOUR[i]; if (!step) { localStorage.setItem('noct.tour', '1'); return; }
  if (step[0] === '.right' && inEditor && state.video.length && !state.sel) select('video', state.video[0].id); // que se vean los ajustes de un clip
  const el = $(step[0]); if (!el || !el.getBoundingClientRect().width) return startTour(i + 1);
  const r = el.getBoundingClientRect(), pad = 6;
  const L = document.createElement('div'); L.id = 'tourLayer'; L.className = 'tour-layer';
  L.innerHTML = `<div class="tour-hole" style="left:${r.left - pad}px;top:${r.top - pad}px;width:${r.width + pad * 2}px;height:${r.height + pad * 2}px"></div>
    <div class="tour-card"><div class="tour-n">${i + 1} / ${TOUR.length}</div><h3>${step[1]}</h3><p>${step[2]}</p>
    <div class="tour-btns"><button class="ghost small" data-t="skip">Saltar</button><button class="primary small" data-t="next">${i === TOUR.length - 1 ? '¡A editar!' : 'Siguiente'}</button></div></div>`;
  document.body.append(L);
  const card = $('.tour-card', L), cw = 320, ch = card.offsetHeight || 170;
  let x = r.right + 16, y = r.top;
  if (x + cw > innerWidth - 10) x = r.left - cw - 16;
  if (x < 10) { x = Math.min(Math.max(10, r.left), innerWidth - cw - 10); y = r.top - ch - 16; if (y < 10) y = r.bottom + 16; }
  y = Math.min(Math.max(10, y), innerHeight - ch - 10);
  card.style.left = x + 'px'; card.style.top = y + 'px';
  $('[data-t=next]', L).onclick = () => startTour(i + 1);
  $('[data-t=skip]', L).onclick = () => { L.remove(); localStorage.setItem('noct.tour', '1'); };
}
function showEditor() {
  inEditor = true; $('#tbHelp').classList.remove('hidden');
  if (!localStorage.getItem('noct.tour') && !navigator.webdriver) setTimeout(() => { if (inEditor && !$('#tourLayer')) startTour(0); }, 700);
  $('#home').classList.add('hidden');
  $('#editor').classList.remove('hidden'); $('#timelineArea').classList.remove('hidden');
  $('#navEditor').classList.remove('hidden'); $('#navHome').classList.remove('active'); $('#navEditor').classList.add('active');
  $('#tbProject').textContent = state.name || '';
  updateVersionChip();
  requestAnimationFrame(() => { renderAll(); });
}
// Apartados de la pantalla de proyectos: uno por canal de la suite y «Otros» (sin canal). La barra de arriba elige
// cuál se ve (al abrir, Nefralis).
const PROJECT_GROUPS = SOLO ? [['', 'Tus proyectos', '#e0434f']] : [...Suite.datos.canales.map((c) => [c.id, c.nombre, c.color]), ['', 'Otros', '#7d8597']];
let canalActual = SOLO ? 'otros' : Suite.CANAL_DEFECTO;
function projectCard(p) {
  const el = document.createElement('div'); el.className = 'project-card';
  const when = new Date(p.modified).toLocaleDateString('es-ES', { day: 'numeric', month: 'short' });
  el.innerHTML = `<div class="pc-thumb" ${p.thumb ? `style="background-image:url('${p.thumb}')"` : ''}>${p.thumb ? '' : '◐'}<span class="pc-dur">${fmtLen(p.duration)}</span></div>
    <div class="pc-body"><div class="pc-name">${esc(p.name)}</div>
    <div class="pc-meta"><span>${when} · ${p.carousel ? `<b class="pc-car">Carrusel</b> · ${p.clips} diapositivas` : `${p.clips} ${p.clips === 1 ? 'clip' : 'clips'}${p.audioClips ? ' · ' + p.audioClips + (p.audioClips === 1 ? ' audio' : ' audios') : ''}`}${p.versions ? ` · <b class="pc-v">v${p.version || p.versions}</b>` : ''}${p.viralis ? ' · <b class="pc-vir">Noctguion</b>' : ''}</span><button class="pc-del" title="Eliminar proyecto">Eliminar</button></div></div>`;
  const open = async () => { const r = await caplis.openProjectFile(p.filePath); loadProjectObject(r.project, r.filePath); showEditor(); };
  const del = async () => { if (await askConfirm('¿Eliminar «' + p.name + '»?', 'Tus vídeos y audios no se borran, solo el proyecto.', 'Eliminar proyecto', true)) { await caplis.deleteProject(p.filePath); renderProjects(); } };
  const dup = async () => { // copia para probar otra versión sin tocar la original
    const r = await caplis.openProjectFile(p.filePath); const name = (r.project.name || p.name) + ' (copia)';
    const np = await caplis.saveProjectAs({ ...r.project, name }, name, null, false); await renderProjects();
    toast(`Copia creada: «${name}» (la primera de la lista).`, { action: [{ label: 'Cambiarle el nombre', fn: () => rename({ name, filePath: np }) }, { label: 'Abrirla', fn: async () => { const o = await caplis.openProjectFile(np); loadProjectObject(o.project, o.filePath); showEditor(); } }], ms: 12000 });
  };
  const rename = async (q = p) => { // sin abrir el proyecto
    const nn = await askText('Nuevo nombre para «' + q.name + '»', 'Nombre del proyecto', q.name, 'Cambiar nombre'); if (!nn || nn === q.name) return;
    const r = await caplis.openProjectFile(q.filePath);
    const np = await caplis.saveProjectAs({ ...r.project, name: nn }, nn, q.filePath, true);
    if (np && np !== q.filePath) await caplis.deleteProject(q.filePath);
    await renderProjects(); toast(`Ahora se llama «${nn}».`);
  };
  el.onclick = open;
  el.oncontextmenu = (e) => { e.preventDefault(); ctxMenu(e.clientX, e.clientY, [{ label: 'Abrir', action: open }, { label: 'Cambiar nombre…', action: () => rename() }, { label: 'Duplicar', action: dup }, '-', { label: 'Eliminar…', action: del, danger: true }]); };
  $('.pc-del', el).onclick = (e) => { e.stopPropagation(); del(); };
  el.title = 'Clic para abrir · clic derecho: cambiar nombre, duplicar o eliminar';
  return el;
}
// Avisos (28/11/2026): un proyecto nuevo o una versión nueva que aún no has visto → círculo en su canal de la barra.
const avisoClave = (p) => `${p.filePath}|${p.versions || 0}`;
const avisoCanal = (p) => (PROJECT_GROUPS.some((g) => g[0] && g[0] === p.canal) ? p.canal : 'otros');
function pintarAvisosProyectos(list) {
  if (SOLO) return;
  const mapa = {};
  for (const g of PROJECT_GROUPS) {
    const id = g[0] || 'otros';
    mapa[id] = Suite.sinVer('caplis', id, list.filter((p) => avisoCanal(p) === id).map(avisoClave)).length;
  }
  window.__barraSuite?.ponerAvisos(mapa);
}
setInterval(async () => { try { pintarAvisosProyectos(await caplis.listProjects()); } catch {} }, 30000);
async function renderProjects() {
  const grid = $('#projectsGrid'); const list = await caplis.listProjects();
  knownProjectNames = new Set(list.map((p) => String(p.name || '').toLowerCase()));
  $('#quickStart').classList.toggle('compact', list.length > 0);
  renderSysCheck();
  const idCanal = canalActual === 'otros' ? 'otros' : canalActual;
  const nuevos = SOLO ? new Set() : new Set(Suite.sinVer('caplis', idCanal, list.filter((p) => avisoCanal(p) === idCanal).map(avisoClave)));
  $('#projectsEmpty').classList.toggle('hidden', list.length > 0);
  $('#projectsGrid').classList.toggle('hidden', list.length === 0);
  grid.innerHTML = '';
  const conocidos = new Set(PROJECT_GROUPS.map((g) => g[0]).filter(Boolean));
  const grupo = PROJECT_GROUPS.find((g) => g[0] === (canalActual === 'otros' ? '' : canalActual)) || PROJECT_GROUPS[0];
  $('#homeTitulo').textContent = SOLO ? '¿Qué vídeo hacemos hoy?' : grupo[0] ? `Proyectos de ${grupo[1]}` : 'Otros proyectos';
  // la silueta del canal, grande y tenue, de fondo en la cabecera
  const cab = $('.home-head'); cab.classList.toggle('marca-fondo', !SOLO); if (SOLO) $('.home-head p.muted').textContent = 'Suelta tus vídeos y fotos para empezar, o sigue con un proyecto.';
  const pos = '--marca-t:150px;--marca-x:250px;--marca-y:-14px;--marca-r:0deg;--marca-o:.34';
  cab.style.cssText = grupo[0] ? `--marca:var(--sil-canal-${grupo[0]});--marca-color:${grupo[2]};${pos}` : `--marca:var(--sil-proyectos);${pos}`;
  for (const [key, name, color] of [grupo]) {
    const items = list.filter((p) => (conocidos.has(p.canal) ? p.canal : '') === key);
    const sec = document.createElement('section'); sec.className = 'pg-group'; sec.style.setProperty('--gc', color);
    sec.innerHTML = `<div class="pg-head"><span class="pg-dot"></span><h2>${name}</h2><span class="chip">${items.length}</span>${items.length > 8 ? '<input class="pg-search" type="search" placeholder="Buscar proyecto…">' : ''}<button class="ghost small pg-new">＋ Nuevo${key ? ' en ' + name : ''}</button></div><div class="projects-grid"></div>`;
    $('.pg-new', sec).onclick = () => openNewDialog(key);
    const q = $('.pg-search', sec);
    if (q) q.oninput = () => { const v = q.value.trim().toLowerCase(); $$('.project-card', sec).forEach((c) => { c.style.display = !v || $('.pc-name', c).textContent.toLowerCase().includes(v) ? '' : 'none'; }); };
    const g = $('.projects-grid', sec);
    if (!items.length) g.innerHTML = `<div class="pg-empty muted small">${Suite.silueta(key ? 'canal-' + key : 'proyectos', 'vacio-ic')}<div>Sin proyectos${key ? ' de ' + name : ''} todavía.</div></div>`;
    for (const p of items) {
      const card = projectCard(p);
      if (nuevos.has(avisoClave(p))) { card.classList.add('es-nuevo'); $('.pc-name', card).insertAdjacentHTML('afterbegin', `<span class="nuevo-tag">${p.versions > 1 ? 'NUEVA v' + (p.version || p.versions) : 'NUEVO'}</span>`); }
      g.append(card);
    }
    grid.append(sec);
  }
  if (nuevos.size) Suite.marcarVistos('caplis', idCanal, [...nuevos]);
  pintarAvisosProyectos(list);
}
function openNewDialog(canal) { $('#newCanal').value = typeof canal === 'string' ? canal : (canalActual === 'otros' ? '' : canalActual); $('#newName').value = 'Mi vídeo'; $('#newDialog').classList.remove('hidden'); setTimeout(() => $('#newName').select(), 50); }
function createNewProject() {
  const name = $('#newName').value.trim() || 'Mi vídeo';
  const [w, h] = $('#newAspect').value.split('x').map(Number);
  pause();
  Object.assign(state, { name, settings: { width: w, height: h, fps: 30, fit: 'contain' }, media: {}, video: [], audioLanes: [[], []], texts: [], fx: [], captions: null, script: null, sel: null, filePath: null, version: null, viralis: null, carousel: null, publicacion: null, beats: null });
  lastSpans = {}; refreshSidePanels();
  previewingVersion = null; $('#verPreview').classList.add('hidden'); updateVersionChip(); renderFxPanel();
  $('#newDialog').classList.add('hidden');
  $('#stage').style.aspectRatio = `${w}/${h}`; applyFit();
  history.length = 0; hIdx = -1; playT = 0; selText = null; hideTextEditors();
  renderSubList(); renderTextList(); $('#textEditor').classList.add('hidden');
  const canal = $('#newCanal').value;
  if (canal) state.viralis = { canal }; // el proyecto queda en el apartado de su canal
  showEditor(); snapshot(true); setSaved('');
  if ($('#newCarousel').checked) {
    const plat = { '1080x1920': 'tiktok', '1080x1080': 'cuadrado' }[$('#newAspect').value] || 'instagram';
    $('#newCarousel').checked = false;
    applyOpsUI([{ op: 'set_carousel', platform: plat, canal: canal || undefined }], 'Carrusel listo: añade diapositivas de imagen o de texto.').then(() => openTab('carousel'));
  }
}

// ---------- Inicio: empezar rápido (soltar archivos o elegir formato) ----------
let knownProjectNames = new Set();
function nextProjectName(base = 'Mi vídeo') {
  base = String(base || 'Mi vídeo').replace(/\.[a-z0-9]{2,4}$/i, '').replace(/[_]+/g, ' ').trim().slice(0, 60) || 'Mi vídeo';
  if (!knownProjectNames.has(base.toLowerCase())) return base;
  for (let i = 2; i < 999; i++) if (!knownProjectNames.has(`${base} ${i}`.toLowerCase())) return `${base} ${i}`;
  return base + ' ' + Date.now().toString(36);
}
function quickCreate(aspect, { carousel = false, name } = {}) {
  $('#newAspect').value = aspect;
  $$('#newAspectPick button').forEach((b) => b.classList.toggle('on', b.dataset.v === aspect));
  $('#newName').value = name || nextProjectName();
  $('#newCarousel').checked = !!carousel;
  if (!SOLO) $('#newCanal').value = canalActual === 'otros' ? '' : canalActual;
  createNewProject();
}
// Formato más cercano al de un vídeo o foto
function aspectFor(w, h) {
  if (!w || !h) return '1920x1080';
  const r = w / h;
  return r >= 1.2 ? '1920x1080' : r <= 0.68 ? '1080x1920' : r <= 0.9 ? '1080x1350' : '1080x1080';
}
async function quickFromFiles(paths) {
  paths = (paths || []).filter(Boolean); if (!paths.length) return;
  // Windows entrega la selección múltiple en un orden casi aleatorio: se ordena por nombre (IMG_2 antes que IMG_10),
  // que en el móvil suele ser el orden de grabación, y se avisa de cómo cambiarlo.
  const fileBase = (x) => x.split(/[\\/]/).pop();
  const order0 = paths.join('|'); paths = [...paths].sort((a, b) => fileBase(a).localeCompare(fileBase(b),'es', { numeric: true, sensitivity: 'base' }));
  const reordered = paths.length > 1 && paths.join('|') !== order0;
  jobProgress('Preparando tus archivos…', 0.02);
  const infos = [];
  for (let i = 0; i < paths.length; i++) {
    try { infos.push(await importMedia(paths[i])); } catch (e) {
      if (needsFfmpeg(e)) { toast('Para abrir vídeos falta el motor de vídeo (ffmpeg).', { err: true, action: { label: 'Instalarlo', fn: () => { showHome(); renderSysCheck(true).then(() => { const d = $('#sysCheck details'); if (d) d.open = true; $('#sysCheck').scrollIntoView({ block: 'center' }); }); } } }); break; }
      toast('No se pudo abrir ' + paths[i].split(/[\\/]/).pop() + ': ' + cleanErr(e), { err: true });
    }
    jobProgress(`Preparando tus archivos… ${i + 1}/${paths.length}`, (i + 1) / paths.length);
  }
  hideJob();
  if (!infos.length) return;
  // formato: el de la mayoría de vídeos y fotos (un vídeo pesa algo más que una foto); el nombre, del primer vídeo
  const visual = infos.find((m) => m.kind === 'video') || infos.find((m) => m.kind === 'image');
  const vis = infos.filter((m) => (m.kind === 'video' || m.kind === 'image') && m.width && m.height);
  const vote = (a) => vis.reduce((sum, m) => sum + (aspectFor(m.width, m.height) === a ? (m.kind === 'video' ? 1.5 : 1) : 0), 0);
  const aspects = [...new Set(vis.map((m) => aspectFor(m.width, m.height)))].sort((a, b) => vote(b) - vote(a));
  const chosenAspect = aspects[0] || aspectFor(visual && visual.width, visual && visual.height);
  quickCreate(chosenAspect, { name: nextProjectName(visual ? visual.name : infos[0].name) });
  for (const m of infos) state.media[m.path] = m;
  // en el orden en que llegaron: vídeos y fotos a la pista principal; audios debajo, desde el principio
  // las fotos entran con un movimiento suave (alternando) y fundido entre fotos seguidas: un álbum ya «vivo»
  const KB = ['zoomin', 'panright', 'zoomout', 'panleft'];
  let nImg = 0, prevImg = false;
  for (const m of infos) if (m.kind === 'video' || m.kind === 'image') {
    const isImg = m.kind === 'image';
    const c = { id: uid(), mediaId: m.path, in: 0, out: m.duration, speed: 1, volume: 1, muted: false };
    if (isImg) { c.out = Math.min(m.duration, 4); c.fx = { motion: { type: KB[nImg++ % KB.length] } }; if (prevImg) c.transition = { type: 'fade', dur: 0.5 }; }
    prevImg = isImg;
    state.video.push(c);
  }
  // ¿voz o música? por el nombre; si no lo dice, escuchando (la voz hace pausas, la música suena seguida); si no, por la duración
  for (const m of infos) if (m.kind === 'audio') {
    let kind = m.isMusic ? 'music' : m.isVoice ? 'voice' : ES_MUSICA.test(m.name) ? 'music' : /voz|voice|narra|grab|record|nota|whatsapp|ptt/i.test(m.name) ? 'voice' : null;
    if (!kind && m.duration > 4) kind = await caplis.audioKind(m.path, m.duration).catch(() => null);
    if (!kind) kind = m.duration > 12 ? 'music' : m.duration > 4 ? 'voice' : 'sfx';
    const mus = kind === 'music', lane = freeLaneAt(0, m.duration);
    state.audioLanes[lane].push({ id: uid(), mediaId: m.path, in: 0, out: m.duration, start: 0, volume: mus ? 0.5 : 1, fadeIn: 0, fadeOut: mus ? 1.5 : 0, role: kind, ducking: mus || undefined });
  }
  // la música no debe alargar el vídeo: se corta donde acaba la imagen, con un fundido
  const vEnd = videoDur(); // con los solapes de las transiciones
  let trimmed = null;
  if (vEnd > 0) for (const lane of state.audioLanes) for (const a of lane) if (a.role !== 'voice' && a.out - a.in > vEnd) { trimmed = trimmed || { from: a.out - a.in, music: a.role === 'music' }; a.out = a.in + vEnd; a.fadeOut = Math.max(a.fadeOut || 0, 1.5); }
  if (visual) autoFitIfNeeded(visual);
  renderMedia(); renderAll(); history.length = 0; hIdx = -1; snapshot(); requestAnimationFrame(() => zoomFit()); // deshacer no vuelve al proyecto vacío
  const nv = state.video.length, na = state.audioLanes.flat().length;
  // si hay archivos de otra forma, decir qué formato se ha elegido y ofrecer el otro con un clic
  const ASPN = { '1920x1080': 'horizontal (YouTube)', '1080x1920': 'vertical (Reels, TikTok)', '1080x1080': 'cuadrado', '1080x1350': 'Instagram 4:5' };
  const alt = aspects.find((a) => a !== chosenAspect);
  const base = `Listo: ${nv ? nv + (nv === 1 ? ' clip' : ' clips') : ''}${nv && na ? ' y ' : ''}${na ? na + ' audio' + (na > 1 ? 's' : '') : ''} en la línea de tiempo${reordered && nv > 1 ? ', por orden de nombre (para cambiarlo: arrastra un clip o clic derecho → Mover)' : ''}.${trimmed ?` ${trimmed.music ? "La música" : "El audio"} (${fmtShort(trimmed.from)}) se ha ajustado al vídeo (${fmtShort(vEnd)}) con un fundido al final${trimmed.music ? ", y baja sola cuando hablas" : ""}.` : ''}`;
  if (alt) toast(`${base} Formato: ${ASPN[chosenAspect] || chosenAspect}, como la mayoría de tus archivos.`, { action: { label: 'Mejor ' + (ASPN[alt] || alt).replace(/ \(.*\)/, ''), fn: () => { setAspect(alt); renderInspector(); } }, ms: 12000 });
  else {
    // todos con la misma forma: ofrecer igualmente la otra más usada (p. ej. pasar a vertical para TikTok)
    const other = chosenAspect === '1920x1080' ? '1080x1920' : chosenAspect === '1080x1920' ? '1920x1080' : null;
    if (other && nv) toast(`${base} Pulsa Espacio para verlo.`, { action: { label: other === '1080x1920' ? 'Hacerlo vertical (TikTok, Reels)' : 'Hacerlo horizontal (YouTube)', fn: () => { setAspect(other); renderInspector(); } }, ms: 10000 });
    else toast(base + ' Pulsa Espacio para verlo.');
  }
}
function jobProgress(label, p) { $('#job').classList.remove('hidden'); $('#jobLabel').textContent = label; $('#jobBar').style.width = Math.round((p || 0) * 100) + '%'; }

// ---------- Tu equipo: componentes y su instalación ----------
const COMPONENTS = [
  { id: 'ffmpeg', name: 'Motor de vídeo (ffmpeg)', need: 'Imprescindible: importar, previsualizar formas de onda y descargar el MP4.', must: true },
  { id: 'python', name: 'Python', need: 'Necesario para los subtítulos automáticos y las voces neuronales.', size: '≈ 30 MB · 1–2 min' },
  { id: 'whisper', name: 'Subtítulos automáticos (IA local)', need: 'Escribe los subtítulos escuchando el audio. Tras instalarla funciona sin internet (la primera vez que generes descarga su modelo, ≈ 500 MB).', dep: 'python', size: '≈ 200 MB · 2–5 min' },
  { id: 'edgeTts', name: 'Voces neuronales', need: 'Voces naturales gratis para narrar (necesita internet al generar). Sin ellas se usan las voces de Windows.', dep: 'python', size: '≈ 5 MB · 1 min' },
];
let SYS = null;
async function renderSysCheck(force) {
  const box = $('#sysCheck');
  if (!SYS || force) { try { SYS = await caplis.systemCheck(); } catch { return; } }
  const missing = COMPONENTS.filter((c) => !SYS[c.id]);
  const mustMissing = missing.some((c) => c.must);
  box.classList.toggle('hidden', false);
  box.classList.toggle('bad', mustMissing);
  box.classList.toggle('all-ok', !missing.length);
  const row = (c) => {
    const ok = !!SYS[c.id];
    const blocked = c.dep && !SYS[c.dep];
    const action = ok ? '<span class="sc-ok">✓ Listo</span>'
      : !SYS.winget && (c.id === 'ffmpeg' || c.id === 'python') ? `<button class="ghost small" data-web="${c.id}">Cómo instalar</button>`
      : `<button class="${c.must ? 'primary' : 'ghost'} small" data-install="${c.id}" ${blocked ? 'disabled title="Instala antes Python"' : ''}>Instalar</button>`;
    return `<div class="sc-row ${ok ? 'ok' : 'no'}"><span class="sc-dot"></span><div class="sc-txt"><b>${c.name}</b><span class="muted small">${c.need}${!ok && c.size ? ' <i>(' + c.size + ')</i>' : ''}${!ok && blocked ? ' · <b>Después de instalar Python.</b>' : ''}</span></div>${action}</div>`;
  };
  const summary = mustMissing ? '<b>Falta el motor de vídeo.</b> Instálalo para poder trabajar (1 minuto).'
    : missing.length ? `Todo lo básico funciona. ${missing.length === 1 ? 'Hay 1 extra opcional' : 'Hay ' + missing.length + ' extras opcionales'} de IA sin instalar.`
    : 'Todo instalado: vídeo, subtítulos automáticos y voces.';
  box.innerHTML = `<details ${mustMissing ? 'open' : ''}><summary><span class="sc-title">Tu equipo</span><span class="sc-sum">${summary}</span><span class="sc-more small">${missing.length ? 'ver y preparar ▸' : 'ver'}</span></summary>
    <div class="sc-list">${COMPONENTS.map(row).join('')}</div>
    <p class="muted small sc-foot">Todo es gratis. Hace falta internet solo para instalar (y para las voces neuronales). No hay que reiniciar el PC (tras instalar el motor de vídeo, Noctcut se reinicia solo). Windows puede pedirte permiso la primera vez. Se instala con las herramientas de Windows (winget) y de Python (pip).</p></details>`;
  $$('[data-install]', box).forEach((b) => b.onclick = () => installComponent(b.dataset.install));
  $$('[data-web]', box).forEach((b) => b.onclick = () => caplis.openExternal(b.dataset.web === 'ffmpeg' ? 'https://www.gyan.dev/ffmpeg/builds/' : 'https://www.python.org/downloads/'));
}
async function installComponent(id) {
  const c = COMPONENTS.find((x) => x.id === id); if (!c) return;
  if (!(await askConfirm(`¿Instalar «${c.name}»?`, `${c.need}\n\nPuede tardar unos minutos y quizá Windows te pida permiso.`, 'Instalar'))) return;
  showJob('Instalando ' + c.name + '…', true);
  try {
    const r = await caplis.systemInstall(id);
    hideJob();
    if (r && r.restart) { if (await askConfirm('Instalado', 'Noctcut tiene que reiniciarse para usarlo.', 'Reiniciar ahora')) { caplis.relaunch(); return; } }
    else toast('✓ ' + c.name + ' instalado.');
  } catch (e) { hideJob(); toast(cleanErr(e), { err: true }); }
  finally { $('#jobCancel').classList.add('hidden'); }
  await renderSysCheck(true);
  initTtsPanel().catch(() => {});
}

// ---------- Ayuda: guía rápida y atajos ----------
function openHelp() { $('#helpTour').classList.toggle('hidden', !inEditor); $('#helpDialog').classList.remove('hidden'); }

// ---------- Operaciones compartidas con Claude (lib/ops.js por IPC) ----------
// Errores técnicos → frases que entiende cualquiera
// Importar un archivo; si es un vídeo que este PC no sabe reproducir (p. ej. HEVC sin decodificador),
// se prepara una copia ligera para el visor. El MP4 final usa siempre el original.
async function importMedia(p) {
  const info = await caplis.importMedia(p);
  if (info.kind === 'video' && !(await canPlay(info.url))) {
    try {
      showJob('Preparando la vista previa de ' + info.name + '…', false);
      info.url = await caplis.makeProxy(info.path); info.proxy = true;
    } catch (e) { toast('Este vídeo no se puede ver en la vista previa de este PC, pero saldrá bien en el MP4.', { err: true }); }
    finally { hideJob(); }
  }
  return info;
}
function canPlay(url) {
  return new Promise((res) => {
    const v = document.createElement('video'); v.muted = true; v.preload = 'auto';
    const done = (ok) => { clearTimeout(t); v.removeAttribute('src'); v.load(); res(ok); };
    const t = setTimeout(() => done(true), 8000); // archivos enormes: mejor no hacer copia a ciegas
    v.onloadeddata = () => done(v.videoWidth > 0);
    v.onerror = () => done(false);
    v.src = url;
  });
}
const cleanErr = (e) => {
  const m = String(e && e.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
  if (/ENOENT/.test(m) && /ff(mpeg|probe)/i.test(m)) return 'falta el motor de vídeo (ffmpeg). Instálalo en «Tu equipo», en la pantalla de Proyectos.';
  if (/Invalid data found|moov atom not found|could not find codec|Unknown format/i.test(m)) return 'el archivo está dañado o su formato no es compatible.';
  if (/EBUSY|EPERM|being used by another process/i.test(m)) return 'el archivo está abierto en otro programa. Ciérralo y prueba otra vez.';
  if (/ENOSPC|No space left/i.test(m)) return 'no queda espacio en el disco.';
  if (/ENOENT/.test(m)) return 'no se encuentra el archivo (¿se ha movido o borrado?).';
  if (/sali[oó] con c[oó]digo/.test(m)) { // ffmpeg falló: su última línea útil dice el porqué
    const why = m.split(/\r?\n/).map((x) => x.trim()).filter((x) => x && !/salio con codigo|Conversion failed/i.test(x)).pop();
    return 'el motor de vídeo no pudo terminar' + (why ? ` (${why.slice(0, 140)})` : '') + '.';
  }
  const first = m.split(/\r?\n/).map((x) => x.trim()).filter(Boolean)[0] || m; // la salida larga de ffmpeg no cabe en un aviso
  return first.length > 200 ? first.slice(0, 200) + '…' : first;
};
const needsFfmpeg = (e) => /ENOENT/.test(String(e && e.message || e)) && /ff(mpeg|probe)/i.test(String(e && e.message || e));
async function applyOpsUI(ops, okMsg) {
  if (previewingVersion) { toast('Estás viendo una versión antigua: vuelve a la actual para editar.'); return null; }
  try {
    const r = await caplis.applyOps(exportProjectState(), ops);
    const p = r.project;
    for (const k of ['settings', 'media', 'video', 'audioLanes', 'texts', 'fx']) if (p[k]) state[k] = p[k];
    for (const k of ['captions', 'carousel', 'publicacion', 'viralis']) state[k] = p[k] || null;
    lastSpans = SH.clipSpans(state.video); // las operaciones ya movieron los textos pegados
    $('#stage').style.aspectRatio = `${state.settings.width}/${state.settings.height}`; applyFit();
    await hydrateMedia();
    renderAll(); renderTextList(); renderTextLayer(); refreshSidePanels();
    snapshot();
    if (okMsg) toast(okMsg);
    return r;
  } catch (e) { toast(cleanErr(e), { err: true }); return null; }
}
function refreshSidePanels() {
  const vis = (n) => { const el = $(`[data-panel=${n}]`); return el && !el.classList.contains('hidden'); };
  if (vis('carousel')) renderCarouselPanel();
  if (vis('publish')) renderPublishPanel();
}

// ---------- Carrusel ----------
let CARMETA = null, carSelId = null;
const SLIDE_FIELDS = {
  portada: [['kicker', 'Antetítulo'], ['title', 'Titular'], ['body', 'Subtítulo']],
  texto: [['title', 'Titular'], ['body', 'Texto', 4]],
  lista: [['title', 'Titular'], ['items', 'Puntos (uno por línea)', 5], ['numbered', 'Numerados', 'check']],
  cita: [['quote', 'Cita', 3], ['author', 'Autor']],
  dato: [['number', 'Cifra'], ['body', 'Explicación', 2]],
  cta: [['title', 'Titular'], ['body', 'Llamada a la acción', 2]],
  imagen: [['caption', 'Texto de esta foto (opcional)', 2]],
};
const slideItems = () => SH.layoutVideo(state.video).items;
const currentSlide = () => (state.video.length ? SH.clipIndexAt(state.video, playT + 0.001) : -1);
function goSlide(i) {
  const L = slideItems(); if (!L.length) return;
  const it = L[clamp(i, 0, L.length - 1)];
  pause(); seek(it.start + Math.min(0.5, (it.end - it.start) / 2)); carSelId = it.c.id; renderCarouselPanel();
}
async function carMeta() {
  if (!CARMETA) { try { CARMETA = await caplis.carouselMeta(); } catch { CARMETA = { layouts: {}, channels: {} }; } }
  return CARMETA;
}
function fillCanalSelect(sel, value) {
  const ch = (CARMETA && CARMETA.channels) || {};
  sel.innerHTML = '<option value="">Noctcut (neutro)</option>' + Object.entries(ch).map(([k, n]) => `<option value="${k}">${esc(n)}</option>`).join('');
  sel.value = value || '';
}
function segSet(sel, v) { $$(sel + ' button').forEach((b) => b.classList.toggle('on', b.dataset.v === v)); }
const segGet = (sel) => { const b = $(sel + ' button.on'); return b ? b.dataset.v : null; };
async function renderCarouselPanel() {
  await carMeta();
  const car = state.carousel, on = !!car;
  $('#carOff').classList.toggle('hidden', on); $('#carOn').classList.toggle('hidden', !on);
  const canal = (car && car.canal) || (state.viralis && String(state.viralis.canal || '').toLowerCase().replace(/[^a-z]/g, '')) || '';
  fillCanalSelect($('#carCanalNew'), canal); fillCanalSelect($('#carCanal'), car && car.canal || '');
  const L = slideItems();
  $('#carCount').textContent = L.length + ' diapositiva' + (L.length === 1 ? '' : 's'); $('#carCount').classList.toggle('hidden', !on);
  if (!on) return;
  segSet('#carPlat', car.platform || 'instagram');
  if (document.activeElement !== $('#carDur')) $('#carDur').value = String(car.slideDur ?? 3).replace('.', ',');
  if (document.activeElement !== $('#carHandle')) $('#carHandle').value = car.handle || '';
  $('#carCounter').checked = car.counter !== false; $('#carSwipe').checked = car.swipe !== false;
  const cur = currentSlide();
  if (!carSelId || !state.video.some((c) => c.id === carSelId)) carSelId = L[cur] ? L[cur].c.id : null;
  const box = $('#carSlides'); box.innerHTML = '';
  L.forEach((it, i) => {
    const c = it.c, m = state.media[c.mediaId] || {}, sl = c.slide || {};
    const own = (state.texts || []).filter((t) => t.clip === c.id).sort((a, b) => b.size - a.size)[0];
    const label = sl.title || sl.quote || sl.number || sl.caption || (own && own.text) || m.name || '';
    const el = document.createElement('div'); el.className = 'car-slide' + (c.id === carSelId ? ' sel' : '') + (i === cur ? ' now' : '');
    const thumb = m.thumb || m.url || '';
    el.innerHTML = `<div class="car-thumb" style="aspect-ratio:${state.settings.width}/${state.settings.height}${thumb ? `;background-image:url('${thumb}')` : ''}"><span>${i + 1}</span></div>
      <div class="car-info"><b>${esc(String(label).slice(0, 60))}</b><small>${esc(sl.layout || (m.kind === 'image' ? 'imagen' : m.kind || ''))}</small></div>
      <div class="car-move"><button class="ghost tiny" data-d="-1" title="Subir">▲</button><button class="ghost tiny" data-d="1" title="Bajar">▼</button></div>`;
    el.onclick = (e) => { const b = e.target.closest('button[data-d]'); if (b) { e.stopPropagation(); const to = i + +b.dataset.d; if (to >= 0 && to < L.length) applyOpsUI([{ op: 'move_slide', id: c.id, index: to }]); return; } carSelId = c.id; goSlide(i); };
    box.append(el);
  });
  renderSlideEditor();
}
function renderSlideEditor() {
  const c = state.video.find((x) => x.id === carSelId);
  $('#carEdit').classList.toggle('hidden', !c);
  if (!c) return;
  const i = state.video.indexOf(c), sl = c.slide || {};
  $('#carEditTitle').textContent = `Diapositiva ${i + 1}`;
  const lay = sl.layout || ((state.media[c.mediaId] || {}).generated ? 'texto' : 'imagen');
  const layouts = (CARMETA && CARMETA.layouts) || {};
  $('#carLayout').innerHTML = Object.entries(layouts).map(([k, d]) => `<option value="${k}">${esc(d)}</option>`).join('');
  $('#carLayout').value = lay;
  renderSlideFields(lay, sl);
  const bg = sl.bg && (sl.bg.gradient || (sl.bg.color && [sl.bg.color, sl.bg.color]));
  if (bg) { $('#carBg1').value = '#' + bg[0]; $('#carBg2').value = '#' + (bg[1] || bg[0]); }
}
function renderSlideFields(lay, sl) {
  const box = $('#carFields'); box.innerHTML = '';
  for (const [k, label, kind] of SLIDE_FIELDS[lay] || []) {
    const v = sl[k];
    if (kind === 'check') { box.insertAdjacentHTML('beforeend', `<label class="check"><input type="checkbox" data-k="${k}" ${v ? 'checked' : ''}> ${label}</label>`); continue; }
    const val = Array.isArray(v) ? v.join('\n') : (v ?? '');
    box.insertAdjacentHTML('beforeend', kind ? `<label class="field">${label}<textarea data-k="${k}" rows="${kind}">${esc(val)}</textarea></label>` : `<label class="field">${label}<input type="text" data-k="${k}" value="${esc(val)}"></label>`);
  }
}
function slideFieldsOp() {
  const lay = $('#carLayout').value; const o = { op: 'update_slide', id: carSelId, layout: lay };
  const keys = ['kicker', 'title', 'subtitle', 'body', 'items', 'numbered', 'quote', 'author', 'number', 'cta', 'caption'];
  for (const k of keys) o[k] = null; // lo que no tenga la maqueta se borra
  $$('#carFields [data-k]').forEach((el) => {
    const k = el.dataset.k;
    if (el.type === 'checkbox') o[k] = el.checked || null;
    else if (k === 'items') { const it = el.value.split('\n').map((x) => x.trim()).filter(Boolean); o[k] = it.length ? it : null; }
    else o[k] = el.value.trim() || null;
  });
  return o;
}
function initCarouselPanel() {
  $$('#carPlatNew button, #carFormat button').forEach((b) => b.onclick = () => { $$(`#${b.parentElement.id} button`).forEach((x) => x.classList.toggle('on', x === b)); });
  $('#carMake').onclick = () => applyOpsUI([{ op: 'set_carousel', platform: segGet('#carPlatNew') || 'instagram', canal: $('#carCanalNew').value || undefined }], 'Ahora es un carrusel: añade diapositivas de imagen o de texto.');
  $('#carOffBtn').onclick = () => applyOpsUI([{ op: 'set_carousel', off: true }], 'El proyecto vuelve a ser un vídeo normal.');
  $$('#carPlat button').forEach((b) => b.onclick = () => applyOpsUI([{ op: 'set_carousel', platform: b.dataset.v }]));
  $('#carCanal').onchange = () => applyOpsUI([{ op: 'apply_style', canal: $('#carCanal').value || undefined }], 'Estilo aplicado.');
  $('#carDur').onchange = () => { const v = parseFloat(String($('#carDur').value).replace(',', '.')); if (v > 0) applyOpsUI([{ op: 'set_carousel', slideDur: v }]); };
  $('#carHandle').onchange = () => applyOpsUI([{ op: 'set_carousel', handle: $('#carHandle').value.trim() || null }]);
  $('#carCounter').onchange = () => applyOpsUI([{ op: 'set_carousel', counter: $('#carCounter').checked }]);
  $('#carSwipe').onchange = () => applyOpsUI([{ op: 'set_carousel', swipe: $('#carSwipe').checked }]);
  $('#carLayout').onchange = () => { const c = state.video.find((x) => x.id === carSelId); renderSlideFields($('#carLayout').value, (c && c.slide) || {}); };
  $('#carSlideApply').onclick = () => applyOpsUI([slideFieldsOp()]);
  $('#carSlideDel').onclick = () => { if (carSelId) { const id = carSelId; carSelId = null; applyOpsUI([{ op: 'remove_slide', id }]); } };
  $('#carBgApply').onclick = () => { if (carSelId) applyOpsUI([{ op: 'update_slide', id: carSelId, bg: { gradient: [$('#carBg1').value, $('#carBg2').value] } }]); };
  $('#carAddImg').onclick = async () => {
    const files = await caplis.openMedia(); if (!files || !files.length) return;
    const at = currentSlide() + 1;
    const r = await applyOpsUI(files.map((f, k) => ({ op: 'add_slide', file: f, layout: 'imagen', index: at + k })), files.length + ' diapositiva(s) añadida(s).');
    if (r) goSlide(at);
  };
  $('#carAddText').onclick = async () => {
    const at = currentSlide() + 1;
    const r = await applyOpsUI([{ op: 'add_slide', layout: 'texto', title: 'Titular', body: 'Escribe aquí el texto de la diapositiva.', index: at }]);
    if (r) goSlide(at);
  };
  $('#carExport').onclick = async () => {
    if (!state.carousel) return;
    pause(); showJob('Guardando las imágenes del carrusel…', false);
    try {
      const r = await caplis.carouselExport(exportProjectState(), segGet('#carFormat') || 'jpg', false);
      hideJob(); if (r.canceled) return;
      toast(`${r.count} imágenes ${r.size} listas`, { link: r.sheet || r.files[0], ms: 9000 });
    } catch (e) { hideJob(); toast('No se pudieron guardar las imágenes: ' + cleanErr(e), { err: true }); }
  };
  // Re Pág / Av Pág: diapositiva anterior / siguiente
  document.addEventListener('keydown', (e) => {
    if (!state.carousel || !inEditor || e.target.matches('input, textarea, select')) return;
    if (e.key === 'PageDown') { e.preventDefault(); goSlide(currentSlide() + 1); }
    if (e.key === 'PageUp') { e.preventDefault(); goSlide(currentSlide() - 1); }
  });
}

// ---------- Publicar (texto de la publicación, revisión y paquete de subida) ----------
const normTags = (s) => { const seen = new Set(); return String(s || '').split(/[\s,]+/).filter(Boolean).map((x) => (x.startsWith('#') ? x : '#' + x)).filter((x) => { const k = x.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; }); };
function captionOf(pub) { const d = String(pub.descripcion || '').trim(); const tags = (pub.hashtags || []).filter((t) => !d.toLowerCase().includes(t.toLowerCase())); return [d, tags.join(' ')].filter(Boolean).join('\n\n'); }
function renderPublishPanel() {
  const pub = state.publicacion || {};
  const act = document.activeElement;
  if (act !== $('#pubTitle')) $('#pubTitle').value = pub.titulo || '';
  if (act !== $('#pubDesc')) $('#pubDesc').value = pub.descripcion || '';
  if (act !== $('#pubTags')) $('#pubTags').value = (pub.hashtags || []).join(' ');
  if (act !== $('#pubCover')) $('#pubCover').value = String(pub.portada_s ?? 0.4).replace('.', ',');
  $('#pubDescCount').textContent = String(pub.descripcion || '').length;
  const canal = state.viralis && state.viralis.canal;
  $('#pubCanal').textContent = canal ? 'Noctguion · ' + canal : ''; $('#pubCanal').classList.toggle('hidden', !canal);
  const ex = $('#pubExtra'); ex.innerHTML = '';
  if ((pub.alternativas || []).length) {
    ex.insertAdjacentHTML('beforeend', '<div class="muted small">Títulos alternativos (clic para usar):</div>');
    pub.alternativas.forEach((a) => { const b = document.createElement('button'); b.className = 'ghost tiny alt'; b.textContent = a; b.onclick = () => { const old = pub.titulo; setPub({ titulo: a, alternativas: pub.alternativas.filter((x) => x !== a).concat(old ? [old] : []) }); }; ex.append(b); });
  }
  if (pub.sonido_en_app && pub.sonido_en_app.nombre) ex.insertAdjacentHTML('beforeend', `<div class="note">♪ Sonido en la app: <b>${esc(pub.sonido_en_app.nombre)}</b>${pub.sonido_en_app.artista ? ' · ' + esc(pub.sonido_en_app.artista) : ''}${pub.sonido_en_app.inicio_s != null ? ` (desde ${pub.sonido_en_app.inicio_s} s)` : ''}</div>`);
  if (pub.cuando_publicar || pub.hora) ex.insertAdjacentHTML('beforeend', `<div class="note">🕒 ${esc(String(pub.hora || pub.cuando_publicar).slice(0, 220))}</div>`);
  const isCar = !!state.carousel;
  $('#pubVideoHint').textContent = isCar ? '(slideshow del carrusel)' : '';
  if (!$('#pubWithVideo').dataset.touched) $('#pubWithVideo').checked = !isCar;
}
function setPub(patch) {
  const pub = { ...(state.publicacion || {}) };
  for (const [k, v] of Object.entries(patch)) { if (v === null || v === '' || (Array.isArray(v) && !v.length)) delete pub[k]; else pub[k] = v; }
  state.publicacion = Object.keys(pub).length ? pub : null;
  snapshot(); renderPublishPanel();
}
// Si la lista de consejos está a la vista, se rehace sola tras cada cambio (un consejo arreglado desaparece sin volver a pulsar).
let relintT;
function relint() {
  const out = document.getElementById('pubLintOut'); if (!out || !out.innerHTML.trim() || !out.offsetParent) return;
  clearTimeout(relintT); relintT = setTimeout(async () => { try { renderLint(await caplis.publishLint(exportProjectState())); } catch {} }, 600);
}
function renderLint(r) {
  const out = $('#pubLintOut');
  const li = (cls, m) => `<li class="${cls}">${esc(m)}</li>`;
  out.innerHTML = `<div class="lint-head ${r.ok ? 'ok' : 'bad'}">${r.ok ? '✓ Sin errores' : '✕ ' + r.errores.length + ' error(es)'}${r.avisos.length ? ` · ${r.avisos.length} aviso(s)` : ''}</div><ul>${r.errores.map((m) => li('e', m)).join('')}${r.avisos.map((m) => li('w', m)).join('')}</ul>`;
}
function initPublishPanel() {
  $('#pubTitle').onchange = () => setPub({ titulo: $('#pubTitle').value.trim() });
  $('#pubDesc').oninput = () => { $('#pubDescCount').textContent = $('#pubDesc').value.length; };
  $('#pubDesc').onchange = () => setPub({ descripcion: $('#pubDesc').value });
  $('#pubTags').onchange = () => setPub({ hashtags: normTags($('#pubTags').value) });
  $('#pubCover').onchange = () => { const v = parseFloat(String($('#pubCover').value).replace(',', '.')); setPub({ portada_s: isFinite(v) ? Math.max(0, v) : null }); };
  $('#pubCoverHere').onclick = () => setPub({ portada_s: Math.round(playT * 100) / 100 });
  $('#pubCopyDesc').onclick = async () => { await caplis.copyText(captionOf(state.publicacion || {})); toast('Descripción y hashtags copiados.'); };
  $('#pubSuggestTags').onclick = () => {
    const tags = suggestHashtags(); if (!tags.length) { toast('Pon antes subtítulos o algún texto: los hashtags salen de lo que se dice y se lee en el vídeo.'); return; }
    const cur = ((state.publicacion || {}).hashtags || []), low = new Set(cur.map((x) => x.toLowerCase())), fresh = tags.filter((x) => !low.has(x.toLowerCase())), all = [...cur, ...fresh].slice(0, Math.max(12, cur.length));
    if (!fresh.length || all.length === cur.length) { toast('Ya tienes esos hashtags (o 12 o más): no he añadido ninguno.'); return; }
    setPub({ hashtags: all }); $('#pubTags').value = all.join(' ');
    if (!$('#pubTitle').value.trim()) { const t = (state.texts || []).find((x) => !x.img && x.text && x.text.length > 3); if (t) { $('#pubTitle').value = t.text.replace(/\n/g, ' '); $('#pubTitle').dispatchEvent(new Event('change')); } }
    toast('Hashtags sugeridos con las palabras de tu vídeo. Quita o cambia los que no te gusten.');
  };
  $('#pubCopyTags').onclick = async () => { await caplis.copyText(((state.publicacion || {}).hashtags || []).join(' ')); toast('Hashtags copiados.'); };
  $('#pubImport').onclick = async () => { const f = await caplis.publishImportJson(); if (f) applyOpsUI([{ op: 'set_publish', file: f }], 'Publicación importada.'); };
  $('#pubWithVideo').onchange = () => { $('#pubWithVideo').dataset.touched = '1'; };
  $('#pubLint').onclick = async () => { try { renderLint(await caplis.publishLint(exportProjectState())); } catch (e) { toast(cleanErr(e), { err: true }); } };
  $('#pubPackage').onclick = async () => {
    if (!state.video.length) { toast('No hay nada que publicar todavía.', { err: true }); return; }
    pause(); showJob('Preparando la carpeta para subir…', true);
    try {
      const r = await caplis.publishPackage(bakeEmojiTexts(exportProjectState()), $('#pubWithVideo').checked, false);
      hideJob(); if (r.canceled) return;
      toast('Carpeta para subir lista (vídeo, portada y texto para copiar): ' + r.carpeta, { link: r.descripcion || r.carpeta, ms: 10000 });
    } catch (e) { hideJob(); toast(/SIGKILL|abort/i.test(cleanErr(e)) ? 'Cancelado.' : 'Error: ' + cleanErr(e), { err: !/SIGKILL|abort/i.test(cleanErr(e)) }); }
  };
}

// ---------- Render global ----------
function renderAll() { renderMedia(); renderHeads(); renderRuler(); renderTracks(); renderInspector(); setPlayhead(); updateEnhanceTarget(); $('#tbProject').textContent = inEditor ? (state.name || '') : ''; }

// ---------- Eventos UI ----------
function segPick(sel, hidden) { $$(sel + ' button').forEach((b) => b.onclick = () => { $$(sel + ' button').forEach((x) => x.classList.remove('on')); b.classList.add('on'); $(hidden).value = b.dataset.v; }); }
function wire() {
  $('#btnImport').onclick = async () => importFiles(await caplis.openMedia());
  $('#btnPlay').onclick = togglePlay;
  $('#btnStart').onclick = () => seek(0);
  $('#btnEnd').onclick = () => seek(totalDur());
  $('#btnBack').onclick = () => seek(playT - 5);
  $('#btnFwd').onclick = () => seek(playT + 5);
  $('#btnMute').onclick = () => setPreviewMute(!previewMuted);
  $('#volPreview').oninput = (e) => { previewVol = +e.target.value; if (previewVol > 0 && previewMuted) setPreviewMute(false); setPlayhead(); };
  $('#btnSplit').onclick = splitAtPlayhead;
  $('#btnDelete').onclick = deleteSelected;
  $('#btnUndo').onclick = undo; $('#btnRedo').onclick = redo;
  $('#btnAddLane').onclick = () => { state.audioLanes.push([]); renderAll(); snapshot(); toast('Nueva pista de audio abajo: suelta ahí otra música, voz o efecto.'); };
  $('#btnEnhance').onclick = runEnhance;
  $('#btnTts').onclick = runTts;
  initNarrYo();
  $('#btnSave').onclick = () => saveVersion();
  $('#verSave').onclick = saveVersion;
  $('#verPreviewExit').onclick = (e) => { e.stopPropagation(); exitVersionPreview(); };
  $('#verPreviewRestore').onclick = (e) => { e.stopPropagation(); restoreVersion(previewingVersion); };
  $('#tbVersion').onclick = () => { if (inEditor) { openTab('versions'); } };
  $('#jobCancel').onclick = () => { jobCancelled = true; caplis.cancelJob(); };
  $('#zoom').oninput = (e) => setZoom(+e.target.value);
  $('#btnZoomIn').onclick = () => setZoom(PPS * 1.5);
  $('#btnZoomOut').onclick = () => setZoom(PPS / 1.5);
  $('#btnZoomFit').onclick = zoomFit;
  $('#snap').onchange = (e) => snap = e.target.checked;
  // Altura de la línea de tiempo: arrastrando su borde superior (se recuerda)
  {
    const area = $('#timelineArea'), setH = (h) => { h = clamp(Math.round(h), 150, Math.max(180, window.innerHeight - 330)); area.style.setProperty('--tl-h', h + 'px'); return h; };
    const saved = +localStorage.getItem('noct.tlH'); if (saved) setH(saved);
    $('#tlResize').addEventListener('pointerdown', (e) => {
      e.preventDefault(); const y0 = e.clientY, h0 = $('#timeline').getBoundingClientRect().height;
      const mv = (ev) => { setH(h0 + (y0 - ev.clientY)); fitStage(); };
      const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); localStorage.setItem('noct.tlH', Math.round($('#timeline').getBoundingClientRect().height)); renderRuler(); renderTracks(); setPlayhead(); };
      window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up);
    });
    $('#tlResize').ondblclick = () => { area.style.removeProperty('--tl-h'); localStorage.removeItem('noct.tlH'); fitStage(); };
  }

  $('#winMin').onclick = () => caplis.winMinimize();
  $('#winMax').onclick = () => caplis.winMaximize();
  $('#winClose').onclick = async () => { if (inEditor && state.video.length + state.audioLanes.flat().length) await saveProject(true); caplis.winClose(); };
  $('#navHome').onclick = showHome;
  $('#navEditor').onclick = showEditor;

  // Barra común de la suite (Desktop\Iconos\Suite): canales a la izquierda (+ «Otros»), programas a la derecha.
  // Las piezas propias de Noctcut (Proyectos/Editor, nombre, versión, guardado) se recolocan dentro.
  if (!SOLO) {
    const tbNav = $('.tb-nav'), tbInfo = [$('#tbProject'), $('#tbVersion'), $('#tbSaved')], tbWin = [$('#winMin'), $('#winMax'), $('#winClose')];
    const barra = Suite.barra($('.titlebar'), {
      app: 'caplis', canal: canalActual, extra: [{ id: 'otros', nombre: 'Otros', color: '#7d8597' }],
      alCambiar: (c) => { canalActual = c; showHome(); },
      abrirApp: (a, c) => caplis.suiteAbrir(a, c === 'otros' ? null : c),
      ventana: { min: () => tbWin[0].click(), max: () => tbWin[1].click(), cerrar: () => tbWin[2].click() },
    });
    barra.centro.append(tbNav); barra.extra.append(...tbInfo); window.__barraSuite = barra;
    // iconos de Noctcut → siluetas de la suite (mismo dibujo en los 3 programas)
    Suite.cambiarSimbolos({ 'i-media': 'medios', 'i-sound': 'sonidos', 'i-spark': 'mejorar', 'i-mic': 'narrar', 'i-text': 'texto', 'i-cc': 'subtitulos',
      'i-play': 'play', 'i-pause': 'pausa', 'i-trash': 'borrar', 'i-save': 'guardar', 'i-down': 'descargar', 'i-plus': 'anadir', 'i-undo': 'deshacer',
      'i-redo': 'rehacer', 'i-fx': 'efectos', 'i-slides': 'carrusel', 'i-send': 'publicacion', 'i-history': 'versiones' });
    Suite.iconosEn({ '#navHome': 'proyectos', '#navEditor': 'editor' });
    const guardados = document.createElement('div'); guardados.hidden = true; guardados.append(...tbWin); document.body.append(guardados);
    const irA = (c) => { if (!c) return; canalActual = c; barra.ponerCanal(c); inEditor ? showHome() : renderProjects(); };
    caplis.suiteCanalInicial().then(irA);
    caplis.onSuiteCanal(irA);
  } else {
    Suite.cambiarSimbolos({ 'i-media': 'medios', 'i-sound': 'sonidos', 'i-spark': 'mejorar', 'i-mic': 'narrar', 'i-text': 'texto', 'i-cc': 'subtitulos',
      'i-play': 'play', 'i-pause': 'pausa', 'i-trash': 'borrar', 'i-save': 'guardar', 'i-down': 'descargar', 'i-plus': 'anadir', 'i-undo': 'deshacer',
      'i-redo': 'rehacer', 'i-fx': 'efectos', 'i-slides': 'carrusel', 'i-send': 'publicacion', 'i-history': 'versiones' });
    Suite.iconosEn({ '#navHome': 'proyectos', '#navEditor': 'editor' });
  }

  $('#btnNew').onclick = () => openNewDialog();
  $('#btnHelp').onclick = openHelp; $('#tbHelp').onclick = openHelp;
  $('#recBtn').onclick = toggleRecording;
  $('#helpClose').onclick = () => $('#helpDialog').classList.add('hidden');
  $('#helpTour').onclick = () => { $('#helpDialog').classList.add('hidden'); startTour(0); };
  $('#btnOpenFile').onclick = async () => { const r = await caplis.openProject(); if (r && r.project) { loadProjectObject(r.project, r.filePath); showEditor(); } };
  $('#qsPick').onclick = async (e) => { e.stopPropagation(); const files = await caplis.openMedia(); if (files && files.length) quickFromFiles(files); };
  $('#qsDrop').onclick = () => $('#qsPick').click();
  $$('#qsFormats button').forEach((b) => b.onclick = () => b.dataset.v === 'carousel' ? quickCreate('1080x1350', { carousel: true, name: nextProjectName('Mi carrusel') }) : quickCreate(b.dataset.v));
  $('#btnNew2').onclick = () => openNewDialog();
  $('#newCancel').onclick = () => $('#newDialog').classList.add('hidden');
  $('#newCreate').onclick = createNewProject;
  $('#newName').addEventListener('keydown', (e) => { if (e.key === 'Enter') createNewProject(); });
  segPick('#newAspectPick', '#newAspect');

  $('#btnExport').onclick = openExportDialog;
  $('#btnApprove').onclick = approveToNoctplan;
  $('#expCancel').onclick = () => $('#exportDialog').classList.add('hidden');
  $('#expGo').onclick = doExport;
  $('#expFrame').onclick = () => { $('#exportDialog').classList.add('hidden'); exportFrameAtCursor(); };
  // clic derecho en el visor: guardar la imagen que se ve (miniatura)
  $('#stage').addEventListener('contextmenu', (e) => { if (!state.video.length) return; e.preventDefault(); ctxMenu(e.clientX, e.clientY, [{ label: 'Guardar esta imagen (miniatura)', action: exportFrameAtCursor, title: 'PNG del fotograma del cursor, con textos y look' }]); });
  segPick('#expQualityPick', '#expQuality'); segPick('#expMasterPick', '#expMaster');
  $$('.modal').forEach((m) => m.addEventListener('mousedown', (e) => { if (e.target === m) m.classList.add('hidden'); }));

  $('#btnFull').onclick = () => caplis.winFullscreen(true);
  $('#btnFsExit').onclick = (e) => { e.stopPropagation(); caplis.winFullscreen(false); };
  caplis.onWinState((s) => {
    if (s.fullscreen != null) { document.body.classList.toggle('fullscreen', s.fullscreen); $('#btnFsExit').classList.toggle('hidden', !s.fullscreen); setTimeout(() => { renderRuler(); renderTracks(); setPlayhead(); }, 80); }
  });
  window.addEventListener('resize', () => { if (inEditor) { renderRuler(); setPlayhead(); } });

  $('#btnScript').onclick = () => { if (state.script) { $('#ttsText').value = state.script; $('#ttsCount').textContent = state.script.length; } };

  $$('.tabs button').forEach((b) => b.onclick = () => {
    $$('.tabs button').forEach((x) => x.classList.remove('active')); b.classList.add('active');
    $$('.panel').forEach((p) => p.classList.toggle('hidden', p.dataset.panel !== b.dataset.tab));
    $('#btnScript').classList.toggle('hidden', !(b.dataset.tab === 'tts' && state.script));
    if (b.dataset.tab === 'library' && !libData) loadLibrary();
    // Efectos sin nada elegido: se trabaja sobre el clip del cursor (en vez de pedir que se elija uno)
    if (b.dataset.tab === 'fx' && !(state.sel && state.sel.kind === 'video') && state.video.length) { const h = clipAt(playT) || { c: state.video[0] }; select('video', h.c.id); }
    if (b.dataset.tab === 'subs') refreshSubSources();
    if (b.dataset.tab === 'text') renderTextList();
    if (b.dataset.tab === 'fx') renderFxPanel();
    if (b.dataset.tab === 'versions') renderVersions();
    if (b.dataset.tab === 'carousel') renderCarouselPanel();
    if (b.dataset.tab === 'publish') renderPublishPanel();
  });

  // Arrastrar archivos desde Windows
  ['dragenter', 'dragover'].forEach((ev) => document.addEventListener(ev, (e) => { if ([...e.dataTransfer.types].includes('Files')) { e.preventDefault(); document.body.classList.add('dragging'); } }));
  ['dragleave', 'drop'].forEach((ev) => document.addEventListener(ev, (e) => { if (e.target === document.documentElement || ev === 'drop') document.body.classList.remove('dragging'); }));
  document.addEventListener('drop', (e) => {
    if (!e.dataTransfer.files.length) return; e.preventDefault();
    const paths = [...e.dataTransfer.files].map((f) => caplis.pathForFile(f)).filter(Boolean);
    if (!inEditor) { quickFromFiles(paths); return; }
    importFiles(paths);
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'F1') { e.preventDefault(); openHelp(); return; }
    if (e.key === 'Escape') { if (document.body.classList.contains('fullscreen')) { caplis.winFullscreen(false); return; } $$('.modal').forEach((m) => m.classList.add('hidden')); return; }
    const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName) && document.activeElement.type !== 'range' && document.activeElement.type !== 'checkbox';
    // Ctrl+D no hace nada al escribir: duplica también desde el cuadro del texto (p. ej. «Día 1» → «Día 2»)
    if (typing && document.activeElement.closest('#textEditor') && e.ctrlKey && e.key.toLowerCase() === 'd' && state.sel) { e.preventDefault(); document.activeElement.blur(); duplicateSelected(); return; }
    if (typing) return;
    if (e.ctrlKey && e.key.toLowerCase() === 'z') { e.preventDefault(); undo(); return; }
    if (e.ctrlKey && (e.key.toLowerCase() === 'y' || (e.shiftKey && e.key.toLowerCase() === 'z'))) { e.preventDefault(); redo(); return; }
    if (e.ctrlKey && e.key.toLowerCase() === 's') {
      e.preventDefault();
      saveProject(false).then(async (fp) => { if (!fp) return; const v = await caplis.versionsCommit(fp, exportProjectState(), 'Guardado a mano (Ctrl+S)'); if (v && !v.unchanged) { state.version = v.v; updateVersionChip(); saveProject(true); } });
      return;
    }
    if (inEditor && e.ctrlKey && e.key.toLowerCase() === 'd') { e.preventDefault(); duplicateSelected(); return; }
  if (inEditor && e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === 'c' && !window.getSelection().toString()) { e.preventDefault(); copySelected(); return; }
  if (inEditor && e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === 'v') { e.preventDefault(); pasteClip(); return; }
    if (!inEditor || e.ctrlKey || e.altKey) return;
    const k = e.key.toLowerCase();
    if ((e.code === 'Space' || k === 'k') && REC.rec) { e.preventDefault(); REC.rec.stop(); }
    else if (e.code === 'Space' || k === 'k') { e.preventDefault(); togglePlay(); }
    else if (k === 's') splitAtPlayhead();
    else if (k === 'q') trimToCursor('start');
    else if (k === 'w') trimToCursor('end');
    else if (k === 'f') caplis.winFullscreen();
    else if (k === 'm') setPreviewMute(!previewMuted);
    else if (k === 'j') seek(playT - 5);
    else if (k === 'l') seek(playT + 5);
    else if (k === 'z') zoomFit();
    else if (k === '+' || k === '=') setZoom(PPS * 1.5);
    else if (k === '-') setZoom(PPS / 1.5);
    else if (e.key === 'Delete' || e.key === 'Backspace') { if (selText && !$('[data-panel=text]').classList.contains('hidden')) deleteText(); else deleteSelected(); }
    else if (e.key === 'Home') seek(0);
    else if (e.key === 'End') seek(totalDur());
    else if (e.key === 'ArrowLeft') { e.preventDefault(); seek(playT - (e.shiftKey ? 1 : 1 / state.settings.fps)); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); seek(playT + (e.shiftKey ? 1 : 1 / state.settings.fps)); }
  });
}

// ---------- Arranque ----------
(async function start() {
  try { CAT = await caplis.catalog(); FX.setCatalog(CAT._raw); } catch (e) { console.error('catálogo', e); }
  wire();
  $('#stage').classList.add('paused-hint');
  try { new ResizeObserver(() => fitStage()).observe($('#stageWrap')); } catch {}
  initScrub();
  initTimelineHover();
  initLibrary();
  initSubsPanel();
  initTextPanel();
  initCarouselPanel();
  initPublishPanel();
  initBridge();
  showHome();
  // Gancho para pruebas automáticas (scripts/ y el conector): no lo usa la interfaz.
  window.__noct = { addImageOverlay, slowHere, addLibraryAudio, holdLastFrame, autoLightClips, autoCropClips, highlightClip, clipToOverlay, bakeEmojiTexts, followReorder, setClipSpeed, rippleAfterTrim, rippleCut, cutCaptionLine, splitScenes, copySelected, pasteClip, state, relinkMissing, quickFromFiles, quickCreate, importFiles, appendMedia, seek, splitAtPlayhead, showHome, showEditor, openTab, renderAll, select, removeSilences, detachAudio, freezeFrame, duplicateSelected, clipDur, totalDur, exportProject: () => exportProject(), get playT() { return playT; } };
  await initEnhancePanel().catch(() => {});
  await initTtsPanel().catch((e) => toast('Narración: ' + cleanErr(e), { err: true }));
})();
