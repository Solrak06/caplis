// Comprobación de un proyecto SIN renderizar: legibilidad, zona segura, ritmo, gancho, sonido y estilo.
// Reglas de Noctguion (canales/_estetica.md y canales/_caplis.md). Devuelve { ok, errores, avisos, metricas }.
// errores = hay que corregir antes de dar el vídeo por bueno; avisos = revisar.
const path = require('path');
const { describe, normalize } = require('./ops');
const C = require('./catalog');

const CHANNEL_RULES = {
  // Lo que cada canal NO quiere (fichas de canal).
  mrowl: { bannedImpacts: ['glitch', 'rgb', 'flash'], bannedAnims: ['bounce'], bannedTransitions: ['pixelize', 'radial', 'circleopen', 'circleclose', 'squeezeh', 'squeezev'] },
  nefralis: { bannedImpacts: [], bannedAnims: ['bounce', 'typewriter', 'shake'], bannedTransitions: ['pixelize', 'radial', 'circleopen', 'circleclose', 'squeezeh', 'squeezev', 'hlwind', 'hrwind'] },
  solrak: { bannedImpacts: [], bannedAnims: ['typewriter'], bannedTransitions: ['radial', 'squeezeh', 'squeezev'] },
  // canal infantil: nada de glitch/RGB/negativo (agresivo o destellos duros)
  axoloco: { bannedImpacts: ['glitch', 'rgb', 'invert'], bannedAnims: ['typewriter'], bannedTransitions: ['pixelize'] },
};
const words = (s) => String(s || '').trim().split(/\s+/).filter(Boolean).length;
const r2 = (n) => Math.round(n * 100) / 100;
const r2s = (n) => String(r2(n)).replace('.', ','); // en los mensajes: «1,25 s»

function lint(project, { canal = null } = {}) {
  const p = normalize(JSON.parse(JSON.stringify(project)));
  if (p.carousel) return require("./carousel").lintCarousel(p, { canal });
  const d = describe(p);
  const H = p.settings.height || 1920;
  const errores = [], avisos = [];
  const E = (m) => errores.push(m), A = (m) => avisos.push(m);
  const ch = String(canal || (p.viralis && p.viralis.canal) || '').toLowerCase().replace(/\s+/g, '');
  const rules = CHANNEL_RULES[ch] || null;
  const vertical = H > p.settings.width;

  // ── Planos y ritmo (la contraportada, si existe, no cuenta)
  const isOutro = (v) => /contraportada/i.test(v.file || '') || /contraportada/i.test(v.note || '');
  const shots = d.video.filter((v) => !isOutro(v));
  if (!shots.length) E('No hay ningún clip de vídeo.');
  const lens = shots.map((v) => v.end - v.start);
  const media = lens.length ? lens.reduce((a, b) => a + b, 0) / lens.length : 0;
  shots.forEach((v, i) => {
    const len = v.end - v.start;
    if (len > 3.5) E(`Clip ${i + 1} (${v.file}, ${r2s(v.start)}–${r2s(v.end)} s) dura ${r2s(len)} s seguidos: para redes, más de 3,5 s sin cambio aburre. Divídelo (tecla S) o acórtalo.`);
    else if (len > 2.5) A(`Clip ${i + 1} dura ${r2s(len)} s (en Reels/TikTok se suele cambiar cada 1–2 s).`);
    if (len < 0.25) A(`Clip ${i + 1} dura solo ${r2s(len)} s: casi no se ve. ¿Es a propósito?`);
    const m = p.media[p.video[v.i].mediaId] || {};
    const mt = v.fx && v.fx.motion && (v.fx.motion.type || v.fx.motion);
    if (m.kind === 'image' && (!mt || mt === 'none')) E(`Clip ${i + 1} es una foto quieta (${v.file}): ponle movimiento en Efectos → Movimiento.`);
  });
  if (media > 2.4) A(`Cada clip dura de media ${r2s(media)} s (para redes, mejor ≤ 2,2 s).`);
  for (let i = 1; i < shots.length; i++) {
    const a = shots[i - 1].fx && shots[i - 1].fx.motion, b = shots[i].fx && shots[i].fx.motion;
    const ta = a && (a.type || a), tb = b && (b.type || b);
    if (ta && ta === tb && /^pan/.test(ta)) A(`Los clips ${i} y ${i + 1} se mueven hacia el mismo lado: alterna la dirección del movimiento.`);
  }

  // ── Gancho (0–2 s)
  const t0Text = d.texts.find((t) => t.start <= 0.1);
  const firstIsImage = shots[0] && (p.media[p.video[shots[0].i].mediaId] || {}).kind === 'image';
  if (!t0Text) (firstIsImage ? E : A)('Inicio: no hay ningún texto al empezar; un título en el primer segundo ayuda a que no pasen de largo' + (firstIsImage ? '.' : ' (si el título ya va grabado en el vídeo, ignóralo).'));
  else {
    if (t0Text.anim === 'typewriter') E('Inicio: el título del primer instante no debería aparecer letra a letra (tiene que leerse entero desde el principio).');
    if (t0Text.size * H / 1080 < 100 * H / 1920) A(`Inicio: el título es pequeño (${Math.round(t0Text.size * H / 1080)} px); con 100 o más se lee bien en el móvil.`);
  }
  const first = shots[0];
  const fm = first && first.fx && first.fx.motion && (first.fx.motion.type || first.fx.motion);
  if (first && firstIsImage && (!fm || fm === 'none')) E('Inicio: la primera foto no se mueve desde el principio (ponle movimiento en Efectos).');
  else if (first && ['zoomin', 'zoomout', 'punchin', 'pulse'].includes(fm)) {
    const amt = (first.fx.motion.amount ?? (C.MOTIONS[fm] || {}).amount ?? 0.15);
    const len = first.end - first.start;
    if (['zoomin', 'zoomout'].includes(fm) && amt * Math.min(1, 2 / len) < 0.1) A(`Inicio: el zoom del primer clip es suave (${Math.round(amt * Math.min(1, 2 / len) * 100)} % en 2 s; objetivo ≥ 10 %).`);
  }
  const hit0 = d.audio.some((a) => a.role !== 'music' && a.start <= 0.3 && !a.muted) || d.fx.some((f) => f.start <= 0.3);
  if (!hit0) A('Inicio: no hay ningún golpe de sonido o impacto en el primer instante (ayuda a que no pasen de largo).');

  // ── Textos: legibilidad, zona segura, tamaño, fuentes y animaciones
  const fonts = new Set();
  d.texts.forEach((t) => {
    const w = words(t.text), dur = t.end - t.start, need = 0.6 + 0.32 * w;
    const label = `«${String(t.text).slice(0, 30)}» (${r2s(t.start)} s)`;
    if (dur + 0.001 < need) E(`Texto ${label} dura ${r2s(dur)} s; necesita ≥ ${r2s(need)} s para leerse (${w} palabras).`);
    if (w > 8) A(`Texto ${label} tiene ${w} palabras (máximo 8 por pantalla).`);
    if (String(t.text).split('\n').length > 2) A(`Texto ${label} tiene más de 2 líneas.`);
    const px = (t.size || 64) * H / 1080;
    if (px < 56 * H / 1920) E(`Texto ${label} es pequeño (${Math.round(px)} px): en el móvil costará leerse; súbele el tamaño (mínimo 56).`);
    if (vertical) {
      const y = (t.y ?? 0.5) * H;
      if (y - px / 2 < 200 || y + px / 2 > 1560) E(`Texto ${label} está muy ${y < H / 2 ? 'arriba' : 'abajo'} (fuera de la zona segura): en TikTok/Reels lo taparán los botones; muévelo hacia el centro.`);
    }
    fonts.add(t.font || 'Arial');
    if (t.anim && !C.TEXT_ANIMS[t.anim]) E(`Texto ${label}: animación desconocida «${t.anim}».`);
    if (rules && rules.bannedAnims.includes(t.anim)) E(`Texto ${label}: la animación «${t.anim}» no encaja con el canal ${ch}.`);
  });
  if (fonts.size > 2) E(`Hay ${fonts.size} tipos de letra (${[...fonts].join(', ')}): queda más limpio con 2 como mucho.`);
  // Textos que se pisan en el tiempo y en la misma zona
  const T = d.texts;
  for (let i = 0; i < T.length; i++) for (let j = i + 1; j < T.length; j++) {
    const a = T[i], b = T[j];
    if (a.start < b.end && b.start < a.end && Math.abs((a.y ?? 0.5) - (b.y ?? 0.5)) < 0.06 && Math.abs((a.x ?? 0.5) - (b.x ?? 0.5)) < 0.3) E(`Los textos «${String(a.text).slice(0, 20)}» y «${String(b.text).slice(0, 20)}» se superponen.`);
  }

  // ── Transiciones e impactos
  const trs = d.video.filter((v) => v.transition && v.transition.type);
  const soft = trs.filter((v) => ['fade', 'dissolve'].includes(v.transition.type)).length;
  const manyTr = trs.length > Math.max(3, shots.length / 3);
  if (manyTr) A(`Hay ${trs.length} transiciones: en redes se usan sobre todo cortes secos; deja las transiciones para 2–3 momentos (pulsa el ⇄ entre dos clips → Corte).`);
  else if (soft > 1) A(`${soft} fundidos seguidos: en redes suelen quedar mejor los cortes secos y el fundido solo en momentos especiales (pulsa el ⇄ entre dos clips → Corte).`);
  if (rules) trs.forEach((v) => { if (rules.bannedTransitions.includes(v.transition.type)) E(`Transición «${v.transition.type}» (clip ${v.i + 1}) no encaja con el canal ${ch}.`); });
  if (rules) d.fx.forEach((f) => { if (rules.bannedImpacts.includes(f.type)) E(`Impacto «${f.type}» en ${r2s(f.start)} s no encaja con el canal ${ch}.`); });
  const fxs = d.fx.slice().sort((a, b) => a.start - b.start);
  for (let i = 2; i < fxs.length; i++) if (fxs[i].start - fxs[i - 2].start < 1) A(`Tres impactos en menos de 1 s (${r2s(fxs[i - 2].start)} s): satura.`);
  const total = d.duration || 0;
  if (fxs.length > Math.max(3, total / 2.5)) A(`${fxs.length} impactos en ${r2s(total)} s: demasiados (≈ 1 cada 3 s como mucho).`);

  // ── Color: un tratamiento por vídeo
  const looks = new Set(shots.map((v) => (v.fx && v.fx.look) || 'none'));
  if (looks.size > 2) A(`${looks.size} looks distintos (${[...looks].join(', ')}): un tratamiento de color por vídeo.`);

  // ── Sonido
  const isMusic = (a) => a.role === 'music' || (a.role === 'sfx' && /m[uú]sica|music|mezcla/i.test(a.file || ''));
  const music = d.audio.filter((a) => isMusic(a) && !a.muted);
  if (!music.length) E(d.audio.some((a) => isMusic(a)) ? 'La música está silenciada.' : (d.audio.length ? 'No hay música de fondo (las voces y los efectos no cuentan): añádela en Sonidos → Música.' : 'No hay música (añádela en Sonidos → Música).'));
  const covered = []; d.audio.filter((a) => !a.muted).forEach((a) => covered.push([a.start, a.end]));
  d.video.filter((v) => !v.muted).forEach((v) => covered.push([v.start, v.end]));
  covered.sort((a, b) => a[0] - b[0]);
  let cur = 0;
  for (const [a, b] of covered) { if (a - cur > 1.5) E(`Hueco sin audio de ${r2s(a - cur)} s (${r2s(cur)}–${r2s(a)} s).`); cur = Math.max(cur, b); }
  if (total - cur > 1.5) E(`El final (${r2s(cur)}–${r2s(total)} s) se queda sin audio.`);
  const sfx = d.audio.filter((a) => a.role === 'sfx' && !isMusic(a));
  const cutsWithSfx = shots.filter((v) => sfx.some((s) => Math.abs(s.start - v.start) < 0.08)).length;
  if (shots.length > 6 && cutsWithSfx / shots.length > 0.7) A('Casi todos los cortes llevan efecto de sonido: whoosh solo en las transiciones grandes.');
  d.audio.forEach((a) => { if (a.volume > 1.6) A(`El audio «${a.file}» está muy alto (${Math.round(a.volume * 100)} %): puede sonar distorsionado; bájalo.`); });

  // ── Publicación (texto listo para subir)
  if (p.viralis && !(p.publicacion && (p.publicacion.descripcion || p.publicacion.titulo))) A("Sin texto de publicación en el proyecto (op set_publish, o set_publish con file = publicacion.json de Noctguion).");
  if (p.publicacion && (p.publicacion.hashtags || []).length > 15) A(`${p.publicacion.hashtags.length} hashtags: mejor 3–8.`);

  // ── Duración
  if (total > 62) A(`Dura ${r2s(total)} s: más de 60 s ya no es un Short.`);
  if (total < 8) A(`Dura solo ${r2s(total)} s.`);

  const metricas = { duracion: r2(total), planos: shots.length, plano_medio: r2(media), textos: d.texts.length, impactos: d.fx.length, transiciones: trs.length, sfx: sfx.length, tipografias: [...fonts], looks: [...looks], canal: ch || null };
  return { ok: errores.length === 0, errores, avisos, metricas };
}

module.exports = { lint, CHANNEL_RULES };
