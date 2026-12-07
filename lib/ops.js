// Operaciones de edición de un proyecto Noctcut. Las usa el conector (`edit`) para que Claude Code / Noctguion cambien
// el proyecto SIN renderizar: el editor recarga el proyecto en vivo y el usuario lo ve al momento.
//
// Cada operación es un objeto { op: '<nombre>', ...campos }. Los clips de vídeo se pueden referir por id o por
// posición (número, 0 = primero). Ver CONECTOR.md para la lista completa.
const path = require('path');
const fs = require('fs');
const { probe } = require('./ffmpeg');
const { parseAspect } = require('./aspect');
const C = require('./catalog');
const sfxlib = require('./sfx');
const S = require('./shared');
const CH = require('./channels');
const CAR = require('./carousel');
const PUB = require('./publish');
const GEN_DIR = () => process.env.CAPLIS_GEN || path.join(__dirname, '..', 'generado');

const uid = () => Math.random().toString(36).slice(2, 10);
const clipDur = (c) => (c.out - c.in) / (c.speed || 1);

function normalize(p) {
  p.settings = p.settings || { width: 1080, height: 1920, fps: 30 };
  if (!p.settings.fit) p.settings.fit = 'contain';
  p.media = p.media || {};
  p.video = p.video || [];
  p.audioLanes = (p.audioLanes && p.audioLanes.length) ? p.audioLanes : [[], []];
  p.texts = p.texts || [];
  p.fx = p.fx || [];
  for (const c of p.video) if (!c.id) c.id = uid();
  for (const lane of p.audioLanes) for (const c of lane) if (!c.id) c.id = uid();
  for (const t of p.texts) if (!t.id) t.id = uid();
  for (const f of p.fx) if (!f.id) f.id = uid();
  return p;
}

// Posición en el tiempo de cada clip de vídeo (mismo cálculo que el editor y la exportación).
function layout(p) { return S.layoutVideo(p.video); }

async function addMedia(p, file, extra = {}) {
  const abs = path.resolve(file);
  if (!fs.existsSync(abs)) throw new Error('No existe el archivo: ' + abs);
  if (!p.media[abs]) { const info = await probe(abs); Object.assign(info, extra); p.media[abs] = info; }
  else Object.assign(p.media[abs], extra);
  return abs;
}

function findClip(p, ref) {
  if (ref == null) throw new Error('Falta el clip (id o posición).');
  if (typeof ref === 'number' || /^\d+$/.test(String(ref))) { const c = p.video[+ref]; if (!c) throw new Error('No hay clip de vídeo en la posición ' + ref); return c; }
  if (/^#\d+$/.test(String(ref))) { const c = p.video[+String(ref).slice(1) - 1]; if (!c) throw new Error('No hay clip ' + ref); return c; }
  const c = p.video.find((x) => x.id === ref); if (!c) throw new Error('No hay clip de vídeo con id ' + ref); return c;
}
function findAudio(p, ref) {
  for (let l = 0; l < p.audioLanes.length; l++) { const i = p.audioLanes[l].findIndex((c) => c.id === ref); if (i >= 0) return { c: p.audioLanes[l][i], lane: l, i }; }
  throw new Error('No hay clip de audio con id ' + ref);
}
const findById = (list, ref, what) => { const x = list.find((t) => t.id === ref); if (!x) throw new Error(`No hay ${what} con id ${ref}`); return x; };

function freeLane(p, start, dur) {
  for (let i = 0; i < p.audioLanes.length; i++) if (!p.audioLanes[i].some((c) => start < c.start + (c.out - c.in) && start + dur > c.start)) return i;
  p.audioLanes.push([]); return p.audioLanes.length - 1;
}

function pick(o, keys) { const r = {}; for (const k of keys) if (o[k] !== undefined) r[k] = o[k]; return r; }
const CLIP_KEYS = ['in', 'out', 'speed', 'volume', 'muted', 'cropX', 'cropY', 'name', 'note'];
const AUDIO_KEYS = ['start', 'in', 'out', 'volume', 'fadeIn', 'fadeOut', 'role', 'ducking', 'muted', 'afx', 'name', 'note'];
const TEXT_KEYS = ['text', 'start', 'end', 'x', 'y', 'size', 'color', 'outline', 'anim', 'font', 'box', 'glow', 'italic', 'bold', 'hidden', 'role', 'wrap', 'align', 'clip'];
const SLIDE_KEYS = ['layout', 'kicker', 'title', 'subtitle', 'body', 'items', 'numbered', 'quote', 'author', 'number', 'cta', 'caption'];

function mergeFx(old, fx) {
  if (fx === null) return undefined;
  const out = { ...(old || {}), ...fx };
  for (const k of Object.keys(out)) if (out[k] === null) delete out[k];
  if (out.look && !C.LOOKS[out.look]) throw new Error(`Look desconocido «${out.look}». Usa: ${Object.keys(C.LOOKS).join(', ')}`);
  const mt = out.motion && (typeof out.motion === 'string' ? out.motion : out.motion.type);
  if (mt && !C.MOTIONS[mt]) throw new Error(`Movimiento desconocido «${mt}». Usa: ${Object.keys(C.MOTIONS).join(', ')}`);
  return Object.keys(out).length ? out : undefined;
}
function normTransition(tr) {
  if (!tr || tr === 'none' || tr.type === 'none') return null;
  const t = typeof tr === 'string' ? { type: tr } : { ...tr };
  t.type = C.TRANSITION_ALIAS[t.type] || t.type;
  if (!C.TRANSITIONS[t.type]) throw new Error(`Transición desconocida «${t.type}». Usa: ${Object.keys(C.TRANSITIONS).join(', ')}`);
  t.dur = Math.max(0.1, Math.min(3, +t.dur || 0.5));
  return t;
}
function checkAfx(afx) {
  const pr = afx && (typeof afx === 'string' ? afx : afx.preset);
  if (pr && !C.AUDIO_FX[pr]) throw new Error(`Efecto de audio desconocido «${pr}». Usa: ${Object.keys(C.AUDIO_FX).join(', ')}`);
  return afx;
}
function makeText(o) {
  const tpl = C.TEXT_TEMPLATES[o.template] || (o.template ? (() => { throw new Error(`Plantilla de texto desconocida «${o.template}». Usa: ${Object.keys(C.TEXT_TEMPLATES).join(', ')}`); })() : C.TEXT_TEMPLATES.simple);
  const start = +o.start || 0; const dur = o.end != null ? +o.end - start : +(o.dur ?? tpl.dur);
  const t = { id: uid(), text: tpl.text, x: tpl.x, y: tpl.y, size: tpl.size, color: tpl.color, outline: tpl.outline, anim: tpl.anim, italic: !!tpl.italic };
  for (const k of ['font', 'box', 'glow']) if (tpl[k] != null) t[k] = tpl[k];
  Object.assign(t, pick(o, TEXT_KEYS)); t.start = start; t.end = start + Math.max(0.2, dur);
  for (const k of ['color', 'outline', 'box']) if (typeof t[k] === 'string') t[k] = t[k].replace('#', '');
  if (t.anim && !C.TEXT_ANIMS[t.anim]) throw new Error(`Animación de texto desconocida «${t.anim}». Usa: ${Object.keys(C.TEXT_ANIMS).join(', ')}`);
  return t;
}
function makeFx(o) {
  const def = C.IMPACTS[o.type]; if (!def) throw new Error(`Efecto desconocido «${o.type}». Usa: ${Object.keys(C.IMPACTS).join(', ')}`);
  return { id: o.id || uid(), type: o.type, start: Math.max(0, +o.start || 0), dur: +(o.dur ?? def.dur), intensity: +(o.intensity ?? def.intensity) };
}

async function resolveSfx(o) {
  if (o.file) return path.resolve(o.file);
  const q = o.query || o.type || o.sfx; if (!q) throw new Error('add_sfx necesita "file" o "query".');
  const hits = sfxlib.search(q, { limit: 12 });
  if (!hits.length) throw new Error(`No encuentro ningún sonido para «${q}» en la biblioteca.`);
  return hits[Math.min(hits.length - 1, +o.pick || 0)].path;
}

const OPS = {
  async set_project(p, o) {
    if (o.name) p.name = o.name;
    if (o.aspect) { const [w, h] = parseAspect(o.aspect); p.settings.width = w; p.settings.height = h; }
    if (o.fit) p.settings.fit = o.fit;
    if (o.fps) p.settings.fps = +o.fps;
    if (o.script != null) p.script = o.script;
    return 'proyecto actualizado';
  },
  // master final de audio: none | shorts (-14 LUFS) | fuerte (-12) | suave (-16) | cine (-18)
  async set_master(p, o) {
    const k = o.preset || o.master || 'none';
    if (!C.MASTERS[k]) throw new Error(`Master desconocido «${k}». Usa: ${Object.keys(C.MASTERS).join(', ')}`);
    if (k === 'none') delete p.settings.master; else p.settings.master = k;
    return `master de audio: ${C.MASTERS[k].name}`;
  },
  // metadatos de origen (Noctguion: canal, título, run…): se fusionan; null borra la clave
  async set_meta(p, o) {
    const v = o.viralis;
    if (v === null) { delete p.viralis; return 'metadatos de Noctguion borrados'; }
    if (!v || typeof v !== 'object') throw new Error('set_meta necesita "viralis": {canal, titulo, …}.');
    p.viralis = { ...(p.viralis || {}) };
    for (const [k, x] of Object.entries(v)) { if (x === null) delete p.viralis[k]; else p.viralis[k] = x; }
    return 'metadatos de Noctguion: ' + Object.keys(v).join(', ');
  },
  async add_clip(p, o) {
    const id = await addMedia(p, o.file); const m = p.media[id];
    const c = { id: uid(), mediaId: id, in: 0, out: m.duration, speed: 1, volume: 1, muted: false, ...pick(o, CLIP_KEYS) };
    if (o.fx) c.fx = mergeFx(null, o.fx);
    if (o.transition) c.transition = normTransition(o.transition);
    const at = o.index != null ? Math.max(0, Math.min(p.video.length, +o.index)) : p.video.length;
    p.video.splice(at, 0, c); return `clip ${c.id} añadido en la posición ${at}`;
  },
  async update_clip(p, o) {
    const c = findClip(p, o.id ?? o.clip);
    Object.assign(c, pick(o, CLIP_KEYS));
    if (o.fx !== undefined) { const f = mergeFx(c.fx, o.fx); if (f) c.fx = f; else delete c.fx; }
    if (o.transition !== undefined) c.transition = normTransition(o.transition);
    if (c.out <= c.in) throw new Error('El clip quedaría vacío (out <= in).');
    return `clip ${c.id} actualizado`;
  },
  async remove_clip(p, o) { const c = findClip(p, o.id ?? o.clip); p.video = p.video.filter((x) => x !== c); return `clip ${c.id} eliminado`; },
  async move_clip(p, o) {
    const c = findClip(p, o.id ?? o.clip); const i = p.video.indexOf(c); p.video.splice(i, 1);
    const to = Math.max(0, Math.min(p.video.length, +o.index)); p.video.splice(to, 0, c); return `clip ${c.id} movido a ${to}`;
  },
  async split_clip(p, o) {
    const t = +o.t; const L = layout(p);
    const it = o.id != null || o.clip != null ? L.items.find((x) => x.c === findClip(p, o.id ?? o.clip)) : L.items.filter((x) => t >= x.start && t < x.end).pop();
    if (!it || t <= it.start + 0.05 || t >= it.end - 0.05) throw new Error('El instante no cae dentro de un clip.');
    const local = it.c.in + (t - it.start) * (it.c.speed || 1);
    const nc = { ...JSON.parse(JSON.stringify(it.c)), id: uid(), in: local, transition: null };
    it.c.out = local; p.video.splice(p.video.indexOf(it.c) + 1, 0, nc);
    return `clip ${it.c.id} dividido en ${t}s → nuevo ${nc.id}`;
  },
  async replace_media(p, o) {
    const c = findClip(p, o.id ?? o.clip); const id = await addMedia(p, o.file); const m = p.media[id];
    const len = c.out - c.in; c.mediaId = id; c.in = o.in ?? 0; c.out = o.out ?? Math.min(m.kind === 'image' ? c.in + len : m.duration, c.in + len);
    delete c.audioOverride; return `clip ${c.id} ahora usa ${path.basename(id)}`;
  },
  async set_transition(p, o) { const c = findClip(p, o.id ?? o.clip); c.transition = normTransition(o.type ? { type: o.type, dur: o.dur } : o.transition); return `transición de ${c.id}: ${c.transition ? c.transition.type : 'corte'}`; },
  async set_fx(p, o) {
    const targets = o.all ? p.video : (o.ids || o.clips || [o.id ?? o.clip]).map((r) => findClip(p, r));
    for (const c of targets) { const f = mergeFx(c.fx, o.fx); if (f) c.fx = f; else delete c.fx; }
    return `efectos aplicados a ${targets.length} clip(s)`;
  },
  async add_audio(p, o) {
    const id = await addMedia(p, o.file, o.role === 'voice' ? { isVoice: true } : o.role === 'music' ? { isMusic: true } : {}); const m = p.media[id];
    const c = { id: uid(), mediaId: id, in: 0, out: m.duration, start: 0, volume: 1, fadeIn: 0, fadeOut: 0, ...pick(o, AUDIO_KEYS) };
    checkAfx(c.afx); if (c.role === 'music' && c.ducking == null) c.ducking = false;
    const lane = o.lane != null ? +o.lane : freeLane(p, c.start, c.out - c.in);
    while (p.audioLanes.length <= lane) p.audioLanes.push([]);
    p.audioLanes[lane].push(c); return `audio ${c.id} añadido en la pista ${lane + 1} a ${c.start}s`;
  },
  async add_sfx(p, o) {
    const file = await resolveSfx(o);
    return OPS.add_audio(p, { file, start: +(o.start ?? o.t ?? 0), volume: o.volume ?? 0.8, role: 'sfx', fadeIn: o.fadeIn, fadeOut: o.fadeOut, afx: o.afx, in: o.in, out: o.out, name: o.name || o.query, lane: o.lane });
  },
  async update_audio(p, o) {
    const { c, lane } = findAudio(p, o.id ?? o.audio); Object.assign(c, pick(o, AUDIO_KEYS)); checkAfx(c.afx);
    if (o.lane != null && +o.lane !== lane) { p.audioLanes[lane] = p.audioLanes[lane].filter((x) => x !== c); while (p.audioLanes.length <= +o.lane) p.audioLanes.push([]); p.audioLanes[+o.lane].push(c); }
    if (o.file) { const id = await addMedia(p, o.file); c.mediaId = id; if (o.out == null) c.out = p.media[id].duration; }
    return `audio ${c.id} actualizado`;
  },
  async remove_audio(p, o) { const { c, lane } = findAudio(p, o.id ?? o.audio); p.audioLanes[lane] = p.audioLanes[lane].filter((x) => x !== c); return `audio ${c.id} eliminado`; },
  async set_role_volume(p, o) {
    let n = 0; for (const c of p.audioLanes.flat()) { const role = c.role || (p.media[c.mediaId] && p.media[c.mediaId].isVoice ? 'voice' : 'sfx'); if (role === o.role) { c.volume = o.factor != null ? (c.volume ?? 1) * +o.factor : +o.volume; n++; } }
    return `volumen de ${n} clip(s) «${o.role}» cambiado`;
  },
  async add_text(p, o) {
    // slide / clip: el texto va pegado a ese plano (start/end relativos a él; sin end = hasta el final del plano)
    const ref = o.slide ?? o.clip;
    if (ref != null) {
      const c = findClip(p, ref);
      const t = relText(p, c, o); p.texts.push(t);
      return `texto ${t.id} añadido al plano ${c.id}`;
    }
    const t = makeText(o); p.texts.push(t); return `texto ${t.id} añadido (${t.start}–${t.end}s)`;
  },
  async update_text(p, o) {
    const t = findById(p.texts, o.id, 'texto'); const dur = t.end - t.start;
    Object.assign(t, pick(o, TEXT_KEYS)); if (o.start != null && o.end == null) t.end = t.start + (o.dur ?? dur); else if (o.dur != null) t.end = t.start + +o.dur;
    for (const k of ['color', 'outline', 'box']) if (typeof t[k] === 'string') t[k] = t[k].replace('#', '');
    return `texto ${t.id} actualizado`;
  },
  async remove_text(p, o) { const t = findById(p.texts, o.id, 'texto'); p.texts = p.texts.filter((x) => x !== t); return `texto ${t.id} eliminado`; },
  async add_fx(p, o) { const f = makeFx(o); p.fx.push(f); return `efecto ${f.type} (${f.id}) en ${f.start}s`; },
  async update_fx(p, o) { const f = findById(p.fx, o.id, 'efecto'); Object.assign(f, pick(o, ['type', 'start', 'dur', 'intensity'])); makeFx(f); return `efecto ${f.id} actualizado`; },
  async remove_fx(p, o) { const f = findById(p.fx, o.id, 'efecto'); p.fx = p.fx.filter((x) => x !== f); return `efecto ${f.id} eliminado`; },
  async set_captions(p, o) { p.captions = { items: o.items || (p.captions && p.captions.items) || [], style: { ...((p.captions && p.captions.style) || {}), ...(o.style || {}) }, burn: o.burn !== false }; return `${p.captions.items.length} subtítulos`; },
  // ── Carrusel de imágenes (Instagram / TikTok fotos): cada diapositiva es un clip; ver CONECTOR.md
  async set_carousel(p, o) {
    if (o.carousel === null || o.off) { delete p.carousel; return 'el proyecto ya no es un carrusel'; }
    const plat = S.platformOf(o.platform || (p.carousel && p.carousel.platform) || 'instagram');
    if (!plat) throw new Error(`Plataforma desconocida «${o.platform}». Usa: ${Object.keys(S.PLATFORMS).join(', ')}`);
    const prev = p.carousel ? { platform: p.carousel.platform, canal: p.carousel.canal } : null;
    const car = { slideDur: 3, counter: true, swipe: true, ...(p.carousel || {}), platform: plat };
    for (const k of ['slideDur', 'counter', 'swipe', 'swipeText', 'handle', 'scrim', 'motion', 'look', 'counterBox']) if (o[k] !== undefined) { if (o[k] === null) delete car[k]; else car[k] = o[k]; }
    if (o.transition !== undefined) car.transition = o.transition ? normTransition(o.transition) : null;
    const canal = o.canal || (!car.style && p.viralis && p.viralis.canal);
    if (canal && CH.channel(canal)) {
      const st = CH.styleOf(canal); car.canal = CH.key(canal);
      car.style = { font: st.titular.font, font2: st.apoyo.font, color: st.titular.color, outline: st.titular.outline, ...st.carousel };
      if (!car.look && st.look !== 'none') car.look = st.look;
      if (car.handle === undefined && st.handle) car.handle = st.handle; // la cuenta del canal (@Nefralis, @Solrak, @MrOwl)
    }
    if (o.style) car.style = { ...(car.style || {}), ...o.style };
    p.carousel = car;
    const P = S.PLATFORMS[plat]; p.settings.width = P.width; p.settings.height = P.height; p.settings.fit = 'cover';
    // los clips que ya hubiera pasan a ser diapositivas (duración fija)
    for (const [i, c] of p.video.entries()) {
      if ((p.media[c.mediaId] || {}).kind === 'image' && (o.slideDur != null || !c.slide)) c.out = c.in + (+car.slideDur || 3);
      if (i > 0 && o.transition !== undefined) c.transition = car.transition ? { ...car.transition } : null;
    }
    // otra plataforma u otro canal: las maquetas se rehacen (zona segura, tamaños y colores nuevos)
    if (prev && (prev.platform !== car.platform || prev.canal !== car.canal || o.style)) {
      relayoutNow(p);
      for (const c of p.video) if (c.slide) { p.texts = p.texts.filter((t) => !(t.clip === c.id && t.gen)); slideTexts(p, c); }
    }
    return `carrusel ${P.name} (${P.width}×${P.height}), ${p.video.length} diapositiva(s)`;
  },
  async add_slide(p, o) {
    if (!p.carousel) await OPS.set_carousel(p, { platform: o.platform || 'instagram' });
    const car = p.carousel; const W = p.settings.width, H = p.settings.height;
    const st = slideStyle(p);
    let file = o.file, generated = false, bgAuto = false;
    if (!file) { file = await CAR.makeBackground(o.bg || st.carousel.bg, W, H, GEN_DIR()); generated = true; bgAuto = !o.bg; }
    const id = await addMedia(p, file, generated ? { generated: true } : {}); const m = p.media[id];
    const dur = Math.max(0.5, +(o.dur ?? car.slideDur ?? 3));
    const slide = pick(o, SLIDE_KEYS); if (o.bg) slide.bg = CAR.normBg(o.bg); if (bgAuto) slide.bgAuto = true;
    const c = { id: uid(), mediaId: id, in: 0, out: dur, speed: 1, volume: 1, muted: true, slide, ...pick(o, ['note', 'cropX', 'cropY']) };
    if (m.kind !== 'image') { c.in = Math.max(0, +o.in || 0); c.out = Math.min(m.duration, c.in + dur); }
    const hasText = SLIDE_KEYS.some((k) => k !== 'layout' && slide[k] != null) || (o.texts || []).length > 0;
    let fx = car.look ? { look: car.look } : null;
    if (!generated && hasText && car.scrim !== false) fx = { ...(fx || {}), brightness: -0.12, vignette: 0.45 }; // la foto se oscurece un poco bajo el texto
    if (car.motion) fx = { ...(fx || {}), motion: typeof car.motion === 'string' ? { type: car.motion, amount: 0.06 } : car.motion };
    if (o.fx) fx = { ...(fx || {}), ...o.fx };
    if (fx) c.fx = mergeFx(null, fx);
    const at = o.index != null ? Math.max(0, Math.min(p.video.length, +o.index)) : p.video.length;
    if (at > 0 && car.transition) c.transition = { ...car.transition };
    p.video.splice(at, 0, c);
    if (at === 0 && p.video[1] && car.transition && !p.video[1].transition) p.video[1].transition = { ...car.transition };
    slideTexts(p, c, o.texts);
    return `diapositiva ${at + 1} (${c.id})${slide.layout || hasText ? ' · ' + (slide.layout || 'texto') : ''}`;
  },
  async update_slide(p, o) {
    const c = findClip(p, o.id ?? o.slide);
    c.slide = { ...(c.slide || {}) };
    if (o.file) { c.mediaId = await addMedia(p, o.file); delete c.slide.bg; delete c.slide.bgAuto; }
    else if (o.bg) { const f = await CAR.makeBackground(o.bg, p.settings.width, p.settings.height, GEN_DIR()); c.mediaId = await addMedia(p, f, { generated: true }); c.slide.bg = CAR.normBg(o.bg); delete c.slide.bgAuto; }
    if (o.dur != null) c.out = c.in + Math.max(0.5, +o.dur);
    if (o.note !== undefined) c.note = o.note;
    if (o.fx !== undefined) { const f = mergeFx(c.fx, o.fx); if (f) c.fx = f; else delete c.fx; }
    const changed = SLIDE_KEYS.filter((k) => o[k] !== undefined);
    if (changed.length || o.texts) {
      for (const k of changed) { if (o[k] === null) delete c.slide[k]; else c.slide[k] = o[k]; }
      // se rehace la maqueta (y, si vienen `texts`, también los textos propios de la diapositiva)
      p.texts = p.texts.filter((t) => !(t.clip === c.id && (t.gen || o.texts)));
      relayoutNow(p); slideTexts(p, c, o.texts);
    }
    return `diapositiva ${p.video.indexOf(c) + 1} actualizada`;
  },
  async remove_slide(p, o) { return OPS.remove_clip(p, { id: o.id ?? o.slide }); },
  async move_slide(p, o) { return OPS.move_clip(p, { id: o.id ?? o.slide, index: o.index }); },
  // Texto de publicación (como el publicacion.json de Noctguion): titulo, descripcion, hashtags, portada_s…
  async set_publish(p, o) {
    if (o.publicacion === null) { delete p.publicacion; return 'publicación borrada'; }
    let src = o;
    if (o.file) { const f = path.resolve(o.file); if (!fs.existsSync(f)) throw new Error('No existe ' + f); src = { ...JSON.parse(fs.readFileSync(f, 'utf8').replace(/^﻿/, '')), ...o }; }
    const data = {}; for (const k of Object.keys(src)) if (PUB.PUB_KEYS.includes(k)) data[k] = src[k];
    p.publicacion = PUB.mergePublish(p.publicacion, data);
    return 'publicación: ' + Object.keys(data).join(', ');
  },
  // Estilo base de un canal de Noctguion (look, tipografías y colores por papel de texto); en carrusel, también fondos.
  async apply_style(p, o) {
    // Solrak con línea Roblox (o «solrak-roblox») = estilo colorido de los vídeos de juegos de Roblox
    const linea = o.linea || (p.viralis && p.viralis.linea);
    const st = o.canal ? CH.channel(CH.key(o.canal) === 'solrak' && linea === 'roblox' ? 'solrakroblox' : o.canal) : null;
    if (o.canal && !st) throw new Error(`Canal desconocido «${o.canal}». Usa: ${Object.keys(CH.CHANNELS).join(', ')}`);
    const S0 = st || CH.DEFAULT; let n = 0;
    if (o.look !== false && S0.look) for (const c of p.video) { if (/contraportada/i.test(c.note || '')) continue; const f = mergeFx(c.fx, { look: S0.look }); if (f) c.fx = f; }
    for (const t of p.texts) {
      const r = CH.roleOf(t); const s = S0[r] || S0.apoyo;
      t.font = s.font; t.color = (t.gen && r === 'clave') ? S0.carousel.accent : s.color; t.outline = s.outline;
      if (!p.carousel && o.anim !== false && s.anim) t.anim = s.anim;
      if (!t.role) t.role = r; n++;
    }
    if (p.carousel) {
      await OPS.set_carousel(p, { canal: o.canal || p.carousel.canal || 'default' });
      for (const c of p.video) if (c.slide && c.slide.bgAuto) { const f = await CAR.makeBackground(S0.carousel.bg, p.settings.width, p.settings.height, GEN_DIR()); c.mediaId = await addMedia(p, f, { generated: true }); }
    }
    if (o.canal && !(p.viralis && p.viralis.canal)) p.viralis = { ...(p.viralis || {}), canal: CH.key(o.canal) };
    return `estilo ${S0.name}: ${n} texto(s)${o.look !== false ? ', look ' + S0.look : ''}`;
  },
  async clear(p, o) {
    const w = o.what;
    if (w === 'texts') p.texts = []; else if (w === 'fx') p.fx = []; else if (w === 'captions') p.captions = null;
    else if (w === 'audio') p.audioLanes = [[], []];
    else if (w === 'sfx') p.audioLanes = p.audioLanes.map((l) => l.filter((c) => (c.role || 'sfx') !== 'sfx' || (p.media[c.mediaId] || {}).isVoice));
    else if (w === 'clip_fx') p.video.forEach((c) => delete c.fx);
    else throw new Error('clear: what = texts | fx | captions | audio | sfx | clip_fx');
    return `borrado: ${w}`;
  },
  async shift(p, o) {
    // Desplaza audio, textos y efectos que empiezan en o después de `from` (no mueve los clips de vídeo).
    const from = +o.from || 0, by = +o.by || 0; let n = 0;
    for (const c of p.audioLanes.flat()) if (c.start >= from) { c.start = Math.max(0, c.start + by); n++; }
    for (const t of p.texts) if (t.start >= from) { t.start = Math.max(0, t.start + by); t.end += by; n++; }
    for (const f of p.fx) if (f.start >= from) { f.start = Math.max(0, f.start + by); n++; }
    return `${n} elementos desplazados ${by}s`;
  },
  // ── Operaciones en lote y derivadas (pensadas para Claude: mucho montaje con pocas operaciones)
  async duplicate_clip(p, o) {
    const c = findClip(p, o.id ?? o.clip); const n = Math.max(1, Math.min(50, +o.times || 1)); const ids = [];
    let at = o.index != null ? Math.max(0, Math.min(p.video.length, +o.index)) : p.video.indexOf(c) + 1;
    for (let k = 0; k < n; k++) { const nc = { ...JSON.parse(JSON.stringify(c)), id: uid(), ...pick(o, CLIP_KEYS) }; if (o.fx !== undefined) { const f = mergeFx(nc.fx, o.fx); if (f) nc.fx = f; else delete nc.fx; } if (o.transition !== undefined) nc.transition = normTransition(o.transition); if (nc.out <= nc.in) throw new Error('El clip quedaría vacío (out <= in).'); p.video.splice(at++, 0, nc); ids.push(nc.id); }
    return `clip ${c.id} duplicado → ${ids.join(', ')}`;
  },
  async duplicate_text(p, o) {
    const t = findById(p.texts, o.id, 'texto'); const dur = t.end - t.start;
    const starts = o.starts || [o.start != null ? +o.start : t.start + (+o.offset || 0)]; const ids = [];
    for (const s of starts) { const nt = { ...JSON.parse(JSON.stringify(t)), id: uid(), ...pick(o, TEXT_KEYS.filter((k) => k !== 'start' && k !== 'end')) }; delete nt.gen; nt.start = Math.max(0, +s); nt.end = nt.start + (o.dur != null ? +o.dur : dur); for (const k of ['color', 'outline', 'box']) if (typeof nt[k] === 'string') nt[k] = nt[k].replace('#', ''); p.texts.push(nt); ids.push(nt.id); }
    return `texto ${t.id} duplicado → ${ids.join(', ')}`;
  },
  async duplicate_audio(p, o) {
    const { c } = findAudio(p, o.id ?? o.audio); const len = c.out - c.in;
    const starts = o.starts || [o.start != null ? +o.start : c.start + len + (+o.offset || 0)]; const ids = [];
    for (const s of starts) { const nc = { ...JSON.parse(JSON.stringify(c)), id: uid(), ...pick(o, AUDIO_KEYS.filter((k) => k !== 'start')), start: Math.max(0, +s) }; checkAfx(nc.afx); const lane = o.lane != null ? +o.lane : freeLane(p, nc.start, nc.out - nc.in); while (p.audioLanes.length <= lane) p.audioLanes.push([]); p.audioLanes[lane].push(nc); ids.push(nc.id); }
    return `audio ${c.id} duplicado → ${ids.join(', ')}`;
  },
  // Repite un audio (música, ambiente) seguido hasta cubrir `until` segundos (por defecto, todo el vídeo).
  async loop_audio(p, o) {
    const { c, lane } = findAudio(p, o.id ?? o.audio); const len = c.out - c.in; if (len < 0.1) throw new Error('El audio es demasiado corto para repetirlo.');
    const until = o.until != null ? +o.until : layout(p).end;
    const gap = +o.gap || 0; let s = c.start + len + gap, n = 0, last = null; const fadeOut = c.fadeOut; const tpl = JSON.stringify(c);
    while (s < until - 0.05 && n < 200) { const nc = { ...JSON.parse(tpl), id: uid(), start: s, fadeIn: +o.xfade || 0, fadeOut: +o.xfade || 0 }; if (s + len > until) nc.out = nc.in + (until - s); p.audioLanes[lane].push(nc); s += len + gap; n++; last = nc; }
    if (last) { c.fadeOut = +o.xfade || 0; last.fadeOut = fadeOut; }
    return `audio ${c.id} repetido ${n} vez/veces hasta ${Math.round(until * 100) / 100}s`;
  },
  // Varios textos de una vez: `items` (cada uno como add_text) + `defaults` comunes.
  async add_texts(p, o) {
    const out = []; for (const it of o.items || []) out.push(await OPS.add_text(p, { ...(o.defaults || {}), ...(typeof it === 'string' ? { text: it } : it) }));
    return `${out.length} texto(s) añadidos`;
  },
  // Cambia de golpe los textos que cumplan `where` (role, anim, font, clip, ids, from, to, match); sin where = todos.
  async style_texts(p, o) {
    const w = o.where || {}; const re = w.match ? new RegExp(w.match, 'i') : null; let n = 0;
    if (o.set && o.set.anim && !C.TEXT_ANIMS[o.set.anim]) throw new Error(`Animación de texto desconocida «${o.set.anim}». Usa: ${Object.keys(C.TEXT_ANIMS).join(', ')}`);
    for (const t of p.texts) {
      if (w.ids && !w.ids.includes(t.id)) continue; if (w.role && (t.role || CH.roleOf(t)) !== w.role) continue;
      if (w.anim && t.anim !== w.anim) continue; if (w.font && t.font !== w.font) continue; if (w.clip != null && t.clip !== findClip(p, w.clip).id) continue;
      if (w.from != null && t.start < +w.from) continue; if (w.to != null && t.start >= +w.to) continue; if (re && !re.test(t.text || '')) continue;
      const set = pick(o.set || {}, TEXT_KEYS.filter((k) => !['start', 'end', 'clip'].includes(k)));
      for (const [k, v] of Object.entries(set)) { if (v === null) delete t[k]; else t[k] = (['color', 'outline', 'box'].includes(k) && typeof v === 'string') ? v.replace('#', '') : v; }
      if (o.scale) t.size = Math.round(t.size * +o.scale); if (o.dx) t.x += +o.dx; if (o.dy) t.y += +o.dy; n++;
    }
    return `${n} texto(s) cambiados`;
  },
  // Un mismo impacto en varios instantes: `starts` o `every` (+ from, to).
  async add_fx_series(p, o) {
    const starts = seriesStarts(p, o); for (const s of starts) p.fx.push(makeFx({ ...o, id: undefined, start: s }));
    return `${starts.length} × ${o.type}`;
  },
  // Un mismo sonido en varios instantes; con `queries` (lista) los va alternando.
  async add_sfx_series(p, o) {
    const starts = seriesStarts(p, o); const qs = o.queries || [o.query || o.file];
    for (const [i, s] of starts.entries()) { const q = qs[i % qs.length]; await OPS.add_sfx(p, { ...o, ...(o.file && !o.queries ? {} : { file: undefined, query: q }), start: s + (+o.offset || 0) }); }
    return `${starts.length} sonido(s) añadidos`;
  },
  // Transición en todos los cortes (o en `ids`); `types` (lista) las va alternando.
  async set_transitions(p, o) {
    const targets = o.ids ? o.ids.map((r) => findClip(p, r)) : p.video.slice(1); const types = o.types || [o.type ?? o.transition ?? 'none'];
    targets.forEach((c, i) => { const ty = types[i % types.length]; c.transition = normTransition(typeof ty === 'string' ? { type: ty, dur: o.dur } : ty); });
    return `transición en ${targets.length} corte(s)`;
  },
  // Rampa de velocidad: trocea un clip en `steps` tramos con velocidad de `from` a `to` (ease: linear | in | out | inout).
  async speed_ramp(p, o) {
    const c = findClip(p, o.id ?? o.clip); if ((p.media[c.mediaId] || {}).kind === 'image') throw new Error('speed_ramp no se aplica a imágenes.');
    const n = Math.max(2, Math.min(24, +o.steps || 6)); const a = +(o.from ?? c.speed ?? 1), b = +(o.to ?? 1); if (!(a > 0 && b > 0)) throw new Error('from y to deben ser > 0.');
    const ease = { in: (x) => x * x, out: (x) => 1 - (1 - x) * (1 - x), inout: (x) => (x < 0.5 ? 2 * x * x : 1 - 2 * (1 - x) * (1 - x)) }[o.ease] || ((x) => x);
    const s0 = o.in != null ? Math.max(c.in, +o.in) : c.in, s1 = o.out != null ? Math.min(c.out, +o.out) : c.out; if (s1 - s0 < 0.1 * n) throw new Error('El tramo es demasiado corto para tantos pasos.');
    const parts = []; const base = JSON.parse(JSON.stringify(c));
    if (s0 > c.in + 0.01) parts.push({ ...JSON.parse(JSON.stringify(base)), out: s0 });
    for (let k = 0; k < n; k++) parts.push({ ...JSON.parse(JSON.stringify(base)), in: s0 + (s1 - s0) * k / n, out: s0 + (s1 - s0) * (k + 1) / n, speed: Math.round((a + (b - a) * ease(k / (n - 1))) * 1000) / 1000 });
    if (s1 < c.out - 0.01) parts.push({ ...JSON.parse(JSON.stringify(base)), in: s1 });
    parts.forEach((x, k) => { if (k) { x.id = uid(); x.transition = null; } });
    Object.assign(c, parts[0]); p.video.splice(p.video.indexOf(c) + 1, 0, ...parts.slice(1));
    return `rampa ${a}×→${b}× en ${n} tramos (clip ${c.id})`;
  },
  // Recorta el montaje a `dur` segundos quitando por el final (acorta el último clip que cruce el límite).
  async trim_to(p, o) {
    const dur = +o.dur; if (!(dur > 0)) throw new Error('trim_to necesita "dur" > 0.'); const L = layout(p); let n = 0;
    for (const it of L.items) { if (it.start >= dur - 0.05) { p.video = p.video.filter((x) => x !== it.c); n++; } else if (it.end > dur) { it.c.out -= (it.end - dur) * (it.c.speed || 1); n++; } }
    if (o.all !== false) {
      p.audioLanes = p.audioLanes.map((l) => l.filter((c) => c.start < dur - 0.05)); for (const c of p.audioLanes.flat()) if (c.start + (c.out - c.in) > dur) c.out = c.in + (dur - c.start);
      p.texts = p.texts.filter((t) => t.start < dur - 0.05); for (const t of p.texts) if (t.end > dur) t.end = dur; p.fx = p.fx.filter((f) => f.start < dur);
    }
    return `montaje recortado a ${dur}s (${n} clip(s) afectados)`;
  },
  // Lleva los cortes a instantes exactos (p. ej. golpes de la música): `cuts[i]` = final del clip i (desde `first`).
  // Recorta el clip si hay material; si no (o con mode: 'speed'), cambia su velocidad. Las imágenes se alargan sin más.
  async retime_cuts(p, o) {
    const cuts = (o.cuts || []).map(Number); if (!cuts.length) throw new Error('retime_cuts necesita "cuts": [segundos…].');
    const i0 = o.first != null ? p.video.indexOf(findClip(p, o.first)) : 0; let n = 0;
    for (const [k, t] of cuts.entries()) {
      const it = layout(p).items[i0 + k]; if (!it) break; const c = it.c; const d = t - it.start;
      if (d < 0.1) throw new Error(`El corte ${k + 1} (${t}s) queda antes del inicio de su clip (${Math.round(it.start * 100) / 100}s).`);
      const m = p.media[c.mediaId] || {}; const need = d * (c.speed || 1);
      if (m.kind === 'image') c.out = c.in + need;
      else if (o.mode !== 'speed' && c.in + need <= (m.duration ?? Infinity) + 0.01) c.out = c.in + need;
      else c.speed = Math.round(((c.out - c.in) / d) * 1e6) / 1e6;
      n++;
    }
    return `${n} corte(s) recolocados`;
  },
  // Texto cinético: reparte una frase palabra a palabra (o por líneas / trozos con «|») entre start y end.
  async text_sequence(p, o) {
    const src = String(o.text || ''); const mode = o.mode || (src.includes('|') ? 'chunk' : 'word');
    const parts = (mode === 'chunk' ? src.split('|') : mode === 'line' ? src.split(/\n+/) : src.split(/\s+/)).map((s) => s.trim()).filter(Boolean);
    if (!parts.length) throw new Error('text_sequence necesita "text".');
    const ref = o.slide ?? o.clip; const start = +o.start || 0;
    const span = o.end != null ? +o.end - start : o.dur != null ? +o.dur : ref != null ? (() => { const it = layout(p).items.find((x) => x.c === findClip(p, ref)); return it.end - it.start - start; })() : parts.length * 0.4;
    if (span < 0.1 * parts.length) throw new Error('No hay tiempo suficiente para tantas partes.');
    const w = parts.map((s) => (o.even ? 1 : Math.max(3, s.length))); const tot = w.reduce((a, b) => a + b, 0); let t = start, acc = '';
    const { mode: _m, even: _e, accumulate, hold, ...rest } = o;
    for (const [i, s] of parts.entries()) {
      const d = span * w[i] / tot; acc = accumulate ? (acc ? acc + (mode === 'line' ? '\n' : ' ') : '') + s : s;
      await OPS.add_text(p, { ...rest, text: acc, start: Math.round(t * 1000) / 1000, end: Math.round((i === parts.length - 1 ? t + d + (+hold || 0) : t + d) * 1000) / 1000, dur: undefined });
      t += d;
    }
    return `${parts.length} texto(s) en secuencia`;
  },
  // Cambia de golpe los audios que cumplan `where` (role, lane, ids, from, to); sin where = todos.
  async style_audio(p, o) {
    const w = o.where || {}; let n = 0; const set = pick(o.set || {}, AUDIO_KEYS.filter((k) => !['start', 'in', 'out'].includes(k))); checkAfx(set.afx);
    p.audioLanes.forEach((lane, li) => { for (const c of lane) {
      const role = c.role || ((p.media[c.mediaId] || {}).isVoice ? 'voice' : 'sfx');
      if (w.ids && !w.ids.includes(c.id)) continue; if (w.role && role !== w.role) continue; if (w.lane != null && +w.lane !== li) continue;
      if (w.from != null && c.start < +w.from) continue; if (w.to != null && c.start >= +w.to) continue;
      for (const [k, v] of Object.entries(set)) { if (v === null) delete c[k]; else c[k] = v; }
      if (o.gain != null) c.volume = Math.round((c.volume ?? 1) * +o.gain * 1000) / 1000; n++;
    } });
    return `${n} audio(s) cambiados`;
  },
  // Ajusta la duración del montaje al final de un audio (`id`) o del último audio de un papel (`role`, def. voice) + `tail` s.
  async fit_to_audio(p, o) {
    const all = p.audioLanes.flat(); const role = o.role || 'voice';
    const cs = o.id ? [findAudio(p, o.id).c] : all.filter((c) => (c.role || ((p.media[c.mediaId] || {}).isVoice ? 'voice' : 'sfx')) === role);
    if (!cs.length) throw new Error(`fit_to_audio: no hay audio «${o.id || role}».`);
    const end = Math.max(...cs.map((c) => c.start + (c.out - c.in))) + (+o.tail || 0); const L = layout(p);
    if (L.end > end + 0.05) return OPS.trim_to(p, { dur: end, all: false });
    const last = p.video[p.video.length - 1]; if (!last) throw new Error('No hay clips de vídeo.');
    const m = p.media[last.mediaId] || {}; const extra = (end - L.end) * (last.speed || 1);
    if (extra > 0.01) { if (m.kind === 'image' || last.out + extra <= (m.duration ?? Infinity) + 0.01) last.out += extra; else last.speed = Math.round(((last.out - last.in) / ((last.out - last.in) / (last.speed || 1) + (end - L.end))) * 1e6) / 1e6; }
    return `montaje ajustado a ${Math.round(end * 100) / 100}s`;
  },
  async reorder_clips(p, o) {
    if (o.reverse) { p.video.reverse(); } else { const cs = (o.order || []).map((r) => findClip(p, r)); if (new Set(cs).size !== cs.length) throw new Error('reorder_clips: hay clips repetidos en "order".'); p.video = [...cs, ...p.video.filter((c) => !cs.includes(c))]; }
    if (p.video[0]) p.video[0].transition = p.video[0].transition || null;
    return `orden: ${p.video.map((c) => c.id).join(', ')}`;
  },
};

// Instantes de una serie: `starts` explícitos, `cuts: true` (cada corte de vídeo) o `every` segundos entre from y to.
function seriesStarts(p, o) {
  const L = layout(p); const total = Math.max(0, ...L.items.map((x) => x.end));
  let st;
  if (Array.isArray(o.starts)) st = o.starts.map(Number);
  else if (o.cuts) st = L.items.slice(1).map((x) => x.start);
  else if (+o.every > 0) { st = []; for (let t = +o.from || 0; t < (o.to != null ? +o.to : total) - 0.01 && st.length < 500; t += +o.every) st.push(Math.round(t * 1000) / 1000); }
  else throw new Error(`${o.op} necesita "starts", "cuts": true o "every".`);
  st = st.filter((t) => t >= 0 && (o.from == null || t >= +o.from) && (o.to == null || t < +o.to));
  if (!st.length) throw new Error(`${o.op}: no hay ningún instante.`);
  return st;
}

// Estilo del carrusel: el del canal (si lo tiene) con los colores propios del carrusel por encima.
function slideStyle(p) {
  const car = p.carousel || {}; const base = car.canal ? CH.styleOf(car.canal) : CH.DEFAULT;
  return car.style ? { ...base, carousel: { ...base.carousel, ...car.style } } : base;
}
// Texto pegado a un plano: start/end relativos al plano; sin end ni dur, dura hasta el final del plano.
function relText(p, c, o, extra = {}) {
  const it = layout(p).items.find((x) => x.c === c);
  const rs = +o.start || 0;
  const end = o.end != null ? it.start + +o.end : o.dur != null ? it.start + rs + +o.dur : it.end;
  const { slide, ...rest } = o;
  return makeText({ ...extra, ...rest, clip: c.id, start: it.start + rs, end: Math.max(it.start + rs + 0.2, Math.min(it.end, end)) });
}
// Recoloca ya los textos pegados (dentro de una operación, antes de crear otros nuevos).
let spansCache = null;
function relayoutNow(p) { if (spansCache) { S.followClips(p, spansCache); spansCache = S.clipSpans(p.video); } }
// Textos de una diapositiva: los de su maqueta (gen: true, se rehacen con update_slide) + los propios (relativos).
function slideTexts(p, c, extra) {
  const it = layout(p).items.find((x) => x.c === c); const car = p.carousel || {};
  const sl = c.slide || {};
  if (sl.layout || SLIDE_KEYS.some((k) => k !== 'layout' && sl[k] != null)) {
    const { texts } = CAR.layoutTexts(sl, { W: p.settings.width, H: p.settings.height, platform: car.platform, style: slideStyle(p) });
    for (const t of texts) p.texts.push({ id: uid(), ...t, start: it.start, end: it.end, clip: c.id, gen: true });
  }
  for (const o of extra || []) p.texts.push(relText(p, c, o, { anim: 'none' }));
}

async function applyOps(project, ops) {
  const p = normalize(JSON.parse(JSON.stringify(project)));
  const applied = [];
  if (!Array.isArray(ops)) ops = ops && ops.ops ? ops.ops : [ops];
  for (const [i, o] of ops.entries()) {
    const fn = OPS[o && o.op];
    if (!fn) throw new Error(`Operación ${i + 1}: «${o && o.op}» no existe. Disponibles: ${Object.keys(OPS).join(', ')}`);
    spansCache = S.clipSpans(p.video);
    try { applied.push(await fn(p, o)); }
    catch (e) { spansCache = null; throw new Error(`Operación ${i + 1} (${o.op}): ${e.message}`); }
    S.followClips(p, spansCache); spansCache = null; // los textos pegados a un plano se mueven con él (y se van si se borra)
  }
  return { project: p, applied };
}

// Resumen compacto del proyecto (lo que Claude necesita para editar: ids, tiempos y efectos).
function describe(project) {
  const p = normalize(JSON.parse(JSON.stringify(project)));
  const L = layout(p);
  const name = (id) => (p.media[id] ? p.media[id].name : path.basename(String(id)));
  const round = (n) => Math.round(n * 100) / 100;
  return {
    name: p.name, version: p.version || null, settings: p.settings, duration: round(Math.max(L.end, ...p.audioLanes.flat().map((c) => c.start + (c.out - c.in)), 0)),
    video: L.items.map(({ c, i, start, end }) => ({ i, id: c.id, file: name(c.mediaId), start: round(start), end: round(end), in: round(c.in), out: round(c.out), speed: c.speed || 1, muted: !!c.muted, volume: c.volume ?? 1, transition: c.transition || null, fx: c.fx || null, note: c.note })),
    audio: p.audioLanes.flatMap((lane, l) => lane.map((c) => ({ id: c.id, lane: l, file: name(c.mediaId), path: c.mediaId, role: c.role || (p.media[c.mediaId] && p.media[c.mediaId].isVoice ? 'voice' : 'sfx'), start: round(c.start), end: round(c.start + c.out - c.in), in: round(c.in), out: round(c.out), volume: c.volume ?? 1, fadeIn: c.fadeIn || 0, fadeOut: c.fadeOut || 0, ducking: !!c.ducking, afx: c.afx || null, muted: !!c.muted, name: c.name }))).sort((a, b) => a.start - b.start),
    texts: p.texts.map((t) => ({ ...t })).sort((a, b) => a.start - b.start),
    fx: p.fx.slice().sort((a, b) => a.start - b.start),
    captions: p.captions ? { lines: (p.captions.items || []).length, burn: p.captions.burn !== false, style: p.captions.style } : null,
    script: p.script ? String(p.script).slice(0, 300) : null,
    viralis: p.viralis || null,
    carousel: p.carousel ? { ...p.carousel, slides: L.items.map(({ c, i, start }) => ({ n: i + 1, id: c.id, t: round(start), file: name(c.mediaId), note: c.note, ...(c.slide || {}) })) } : null,
    publicacion: p.publicacion || null,
  };
}

module.exports = { applyOps, describe, normalize, layout, OPS, addMedia };
