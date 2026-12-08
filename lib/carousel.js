// Carruseles de imágenes (Instagram, TikTok fotos…): un proyecto normal de Noctcut en el que cada diapositiva es un
// clip de la pista de vídeo (imagen o fondo de color) y sus textos van «pegados» a ella (t.clip = id del clip).
// Así la vista previa, las versiones y el vídeo-slideshow salen gratis; aquí está lo propio del carrusel:
// maquetas de texto por diapositiva, fondos generados, exportación a imágenes y reglas (lint) de carrusel.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const S = require('./shared');
const CH = require('./channels');

const uid = () => Math.random().toString(36).slice(2, 10);
const hex = (c, d) => String(c || d || '000000').replace('#', '').toLowerCase();

// ── Fondos generados (color liso o degradado) → PNG en caché
function bgKey(bg, W, H) { return crypto.createHash('sha1').update(JSON.stringify(bg) + W + 'x' + H).digest('hex').slice(0, 14); }
function normBg(bg) {
  if (!bg) return null;
  if (typeof bg === 'string') return /^#?[0-9a-f]{6}$/i.test(bg) ? { color: hex(bg) } : { gradient: bg.split(/[,\s]+/).map((x) => hex(x)).slice(0, 4) };
  if (Array.isArray(bg)) return { gradient: bg.map((x) => hex(x)) };
  if (bg.gradient) return { gradient: bg.gradient.map((x) => hex(x)), angle: bg.angle || 'vertical' };
  if (bg.color) return { color: hex(bg.color) };
  return null;
}
async function makeBackground(bg, W, H, genDir) {
  bg = normBg(bg); if (!bg) throw new Error('Fondo no válido: usa {color:"112233"} o {gradient:["111111","333333"]}.');
  const dir = path.join(genDir, 'fondos'); fs.mkdirSync(dir, { recursive: true });
  const out = path.join(dir, `fondo-${bgKey(bg, W, H)}.png`);
  if (fs.existsSync(out)) return out;
  const { FFMPEG, run } = require('./ffmpeg');
  let src;
  if (bg.color) src = `color=c=0x${bg.color}:s=${W}x${H}:d=1`;
  else {
    const cs = bg.gradient.length >= 2 ? bg.gradient : [bg.gradient[0], bg.gradient[0]];
    const [x0, y0, x1, y1] = bg.angle === 'horizontal' ? [0, 0, W, 0] : bg.angle === 'diagonal' ? [0, 0, W, H] : [0, 0, 0, H];
    src = `gradients=s=${W}x${H}:d=1:speed=0:nb_colors=${Math.min(8, cs.length)}:${cs.slice(0, 8).map((c, i) => `c${i}=0x${c}`).join(':')}:x0=${x0}:y0=${y0}:x1=${x1}:y1=${y1}`;
  }
  await run(FFMPEG, ['-y', '-v', 'error', '-f', 'lavfi', '-i', src, '-frames:v', '1', out]);
  return out;
}

// ── Maquetas de texto de una diapositiva
// Tamaños en px REALES (se pasan a la escala de Noctcut, que mide el texto a 1080 de alto).
const LAYOUTS = {
  portada: 'Portada: antetítulo + titular grande + subtítulo',
  texto: 'Titular arriba + párrafo',
  lista: 'Titular + lista de puntos (alineada a la izquierda)',
  cita: 'Cita grande + autor',
  dato: 'Cifra enorme + explicación',
  cta: 'Cierre: titular + llamada a la acción',
  imagen: 'Solo imagen (pie opcional abajo con caja)',
};
function layoutTexts(slide, { W, H, platform, style }) {
  const P = S.PLATFORMS[platform] || S.PLATFORMS.instagram; const s = P.safe;
  const st = style || CH.DEFAULT; const car = st.carousel || CH.DEFAULT.carousel;
  const k = 1080 / H; // px reales → tamaño Noctcut
  const usable = (s.right - s.left) * W * 0.9;
  const wrapFor = (px, f = 0.45) => Math.max(8, Math.floor(usable / (px * f)));
  const T = []; const lay = slide.layout || (slide.items ? 'lista' : slide.quote ? 'cita' : slide.number ? 'dato' : slide.title || slide.body ? 'texto' : 'imagen');
  const mid = (s.top + s.bottom) / 2;
  const add = (role, text, px, y, extra = {}) => {
    if (text == null || String(text).trim() === '') return;
    const base = st[role === 'kicker' || role === 'firma' ? 'firma' : role === 'clave' ? 'clave' : role] || st.apoyo;
    T.push({ role: role === 'kicker' ? 'firma' : role, text: String(text), size: Math.round(px * k), x: 0.5, y, font: base.font, color: hex(base.color), outline: hex(base.outline), anim: 'none', wrap: wrapFor(px, /consolas|mono/i.test(base.font) ? 0.6 : 0.45), ...extra });
  };
  const hTitle = lay === 'portada' ? 92 : 72, hBody = 44;
  const big = (txt) => String(txt || '').length > 38 ? 0.8 : 1; // titulares largos un poco más pequeños
  switch (lay) {
    case 'portada':
      add('kicker', slide.kicker, 34, mid - 0.17, { color: hex(car.accent) });
      add('titular', slide.title, hTitle * big(slide.title), mid - 0.03);
      add('apoyo', slide.body || slide.subtitle, 42, mid + 0.14, { color: hex(car.muted, 'ffffff') });
      break;
    case 'texto':
      add('titular', slide.title, hTitle * big(slide.title), s.top + 0.14);
      add('apoyo', slide.body, hBody, mid + 0.04);
      break;
    case 'lista': {
      add('titular', slide.title, hTitle * big(slide.title), s.top + 0.13);
      const items = (slide.items || []).map((x, i) => (slide.numbered ? `${i + 1}. ` : '• ') + x);
      const lines = items.join('\n');
      add('apoyo', lines, items.length > 5 ? 38 : hBody, mid + 0.06, { align: 'left', x: s.left + 0.03, wrap: wrapFor(items.length > 5 ? 38 : hBody) });
      break;
    }
    case 'cita':
      add('titular', `“${String(slide.quote || slide.title || '').replace(/^[“"]|[”"]$/g, '')}”`, 64, mid - 0.04, { italic: true });
      add('clave', slide.author ? '— ' + slide.author : null, 38, mid + 0.17, { size: Math.round(38 * k), color: hex(car.accent) });
      break;
    case 'dato':
      add('clave', slide.number, 190, mid - 0.1, { size: Math.round(190 * k), color: hex(car.accent), wrap: 0 });
      add('apoyo', slide.body || slide.title, 46, mid + 0.1);
      break;
    case 'cta':
      add('titular', slide.title || '¿Te ha servido?', hTitle, mid - 0.08);
      add('apoyo', slide.body || slide.cta || car.cta, 44, mid + 0.07, { color: hex(car.accent) });
      break;
    case 'imagen':
      add('apoyo', slide.body || slide.caption, 40, s.bottom - 0.1, { box: hex(car.boxDark, '000000'), color: 'ffffff' });
      break;
    default: throw new Error(`Maqueta desconocida «${lay}». Usa: ${Object.keys(LAYOUTS).join(', ')}`);
  }
  for (const t of T) for (const key of ['color', 'outline']) t[key] = hex(t[key]);
  return { layout: lay, texts: T };
}

// ── Exportar cada diapositiva como imagen (JPG/PNG) a tamaño completo, con look y textos, sin movimiento.
function slideProject(project, it) {
  const c = JSON.parse(JSON.stringify(it.c));
  const fx = c.fx ? { ...c.fx } : undefined; if (fx) { delete fx.motion; delete fx.fadeIn; delete fx.fadeOut; }
  const dur = 1;
  const m = project.media[c.mediaId] || {};
  const clip = { ...c, transition: null, fx, speed: 1, out: m.kind === 'image' ? c.in + dur : Math.min(c.out, c.in + dur) };
  const len = it.end - it.start;
  const texts = S.effectiveTexts(project)
    .filter((t) => !t.hidden && (t.clip ? t.clip === c.id : (t.start < it.end - 0.05 && t.end > it.start + Math.min(0.3, len / 2))))
    .map((t) => ({ ...t, start: 0, end: dur + 1, anim: 'none' }));
  return { name: project.name, settings: project.settings, media: project.media, video: [clip], audio: [], audioLanes: [], texts, fx: [], captions: null };
}
async function exportSlides(project, outDir, { format = 'jpg', prefix = '', sheet = true, onProgress = () => {}, only = null } = {}) {
  const { renderProject } = require('./render');
  fs.mkdirSync(outDir, { recursive: true });
  const L = S.layoutVideo(project.video).items;
  if (!L.length) throw new Error('El carrusel no tiene diapositivas.');
  const ext = format === 'png' ? 'png' : 'jpg';
  const files = [];
  for (const it of L) {
    if (only && !only.includes(it.i)) continue;
    const f = path.join(outDir, `${prefix}${String(it.i + 1).padStart(2, '0')}.${ext}`);
    onProgress(files.length / L.length, `Diapositiva ${it.i + 1}/${L.length}`);
    await renderProject(slideProject(project, it), f, { videoOnly: true, frameAt: 0.4 });
    files.push(f);
  }
  let sheetFile = null;
  if (sheet && files.length > 1 && !only) {
    const { FFMPEG, run } = require('./ffmpeg');
    sheetFile = path.join(outDir, `${prefix}_hoja.jpg`);
    const cols = Math.min(files.length, 5), rows = Math.ceil(files.length / cols);
    await run(FFMPEG, ['-y', '-v', 'error', '-framerate', '1', '-start_number', '1', '-i', path.join(outDir, `${prefix}%02d.${ext}`),
      '-vf', `scale=300:-2,tile=${cols}x${rows}:padding=8:margin=8:color=0x111111`, '-frames:v', '1', '-q:v', '3', sheetFile]);
  }
  onProgress(1, 'Carrusel exportado');
  return { files, sheet: sheetFile, count: files.length, size: `${project.settings.width}x${project.settings.height}` };
}

// ── Reglas de carrusel (sin renderizar)
const words = (s) => String(s || '').trim().split(/\s+/).filter(Boolean).length;
const r2 = (n) => Math.round(n * 100) / 100;
const CTA_RE = /gu[aá]rd|s[ií]gue|sigu[eé]|coment|compart|enlace|link|bio|suscr|desliza|dale|like|me gusta|follow|save|share/i;
function lintCarousel(project, { canal = null } = {}) {
  const p = project; const car = p.carousel || {};
  const plat = S.PLATFORMS[car.platform] || S.PLATFORMS.instagram;
  const W = p.settings.width, H = p.settings.height;
  const errores = [], avisos = []; const E = (m) => errores.push(m), A = (m) => avisos.push(m);
  const L = S.layoutVideo(p.video).items; const N = L.length;
  if (N < 2) E(`Un carrusel necesita al menos 2 diapositivas (hay ${N}).`);
  if (N > plat.maxSlides) E(`${N} diapositivas: ${plat.name} admite como mucho ${plat.maxSlides}.`);
  else if (N > 10 && car.platform !== 'tiktok' && car.platform !== 'tiktok34') A(`${N} diapositivas: lo que mejor retiene son 6–10.`);
  if (W !== plat.width || H !== plat.height) A(`El tamaño es ${W}×${H}; para ${plat.name} lo ideal es ${plat.width}×${plat.height}.`);
  const own = (p.texts || []).filter((t) => !t.hidden);
  const fonts = new Set();
  const textsOf = (it) => own.filter((t) => (t.clip ? t.clip === it.c.id : t.start < it.end - 0.05 && t.end > it.start + 0.05));
  L.forEach((it, i) => {
    const T = textsOf(it); const n = i + 1;
    const m = p.media[it.c.mediaId] || {};
    if (m.kind === 'video') A(`Diapositiva ${n} es un vídeo: en el carrusel de imágenes sale solo un fotograma.`);
    if (m.kind === 'image' && m.width && m.width < W * 0.6 && !m.generated) A(`Diapositiva ${n}: la imagen (${m.width}×${m.height}) es pequeña para ${W}×${H}; se verá borrosa.`);
    const total = T.reduce((a, t) => a + words(t.text), 0);
    if (i === 0) {
      if (!T.length) E('La portada (diapositiva 1) no tiene texto: una frase que enganche es lo que hace que la gente deslice.');
      else {
        const big = T.reduce((a, t) => Math.max(a, t.size * H / 1080), 0);
        if (big < 70) A(`Portada: el título es pequeño (${Math.round(big)} px); con 80 o más se lee bien en el móvil.`);
        const hook = T.slice().sort((a, b) => b.size - a.size)[0]; const hw = words(hook.text);
        if (hw > 12) A(`Portada: el título tiene ${hw} palabras; engancha más con 10 o menos.`);
        if (total > 30) A(`Portada con ${total} palabras en total: aligérala.`);
      }
    }
    if (total > 60) E(`Diapositiva ${n}: ${total} palabras (máx. ~45 para que se lea en el móvil).`);
    else if (total > 45) A(`Diapositiva ${n}: ${total} palabras; recorta o divide.`);
    T.forEach((t) => {
      const px = (t.size || 64) * H / 1080; const label = `«${String(t.text).slice(0, 28)}» (diapositiva ${n})`;
      fonts.add(t.font || 'Arial');
      if (px < 30) E(`Texto ${label} es pequeño (${Math.round(px)} px): en el móvil costará leerlo; súbele el tamaño (mínimo 30).`);
      const lines = S.wrapText(t.text, t.wrap).split('\n').length;
      const hpx = lines * px * 1.2;
      const y = (t.y ?? 0.5) * H, top = y - hpx / 2, bot = y + hpx / 2;
      if (top < plat.safe.top * H - 2 || bot > plat.safe.bottom * H + 2) E(`Texto ${label} se sale de la zona segura de ${plat.name} (${Math.round(top)}–${Math.round(bot)} px; permitido ${Math.round(plat.safe.top * H)}–${Math.round(plat.safe.bottom * H)}).`);
      if (!t.wrap && lines === 1 && String(t.text).length * px * 0.48 > W * 0.92) E(`Texto ${label} no cabe a lo ancho: pártelo en dos líneas o reduce el tamaño.`);
    });
    for (let a = 0; a < T.length; a++) for (let b = a + 1; b < T.length; b++) {
      const ta = T[a], tb = T[b];
      const ha = S.wrapText(ta.text, ta.wrap).split('\n').length * ta.size * 1.2 / 1080, hb = S.wrapText(tb.text, tb.wrap).split('\n').length * tb.size * 1.2 / 1080;
      if (Math.abs((ta.y ?? 0.5) - (tb.y ?? 0.5)) < (ha + hb) / 2 * 0.92 && Math.abs((ta.x ?? 0.5) - (tb.x ?? 0.5)) < 0.3) E(`Diapositiva ${n}: «${String(ta.text).slice(0, 18)}» y «${String(tb.text).slice(0, 18)}» se pisan.`);
    }
  });
  if (fonts.size > 2) A(`Hay ${fonts.size} tipos de letra (${[...fonts].join(', ')}): queda más limpio con 2 como mucho.`);
  if (N > 2) { const last = L[N - 1]; const T = textsOf(last); if (!T.some((t) => CTA_RE.test(t.text))) A('La última diapositiva no tiene llamada a la acción (guarda, sigue, comenta, comparte…).'); }
  const looks = new Set(L.map((it) => (it.c.fx && it.c.fx.look) || 'none')); if (looks.size > 2) A(`${looks.size} looks distintos: un tratamiento de color por carrusel.`);
  // Publicación
  const pub = p.publicacion || {};
  if (!pub.descripcion && !pub.titulo) A('Sin texto de publicación: añade descripción y hashtags en Publicar antes de subir.');
  const caption = [pub.descripcion || ''].join('');
  if (caption.length > plat.captionMax) E(`La descripción tiene ${caption.length} caracteres (máx. ${plat.captionMax} en ${plat.name}).`);
  const tags = (pub.hashtags || []).length;
  if (tags > plat.hashtagsMax) E(`${tags} hashtags: ${plat.name} admite ${plat.hashtagsMax}.`);
  const channel = String(canal || car.canal || (p.viralis && p.viralis.canal) || '').toLowerCase();
  const metricas = { diapositivas: N, plataforma: car.platform || 'instagram', tamano: `${W}x${H}`, textos: own.length, tipografias: [...fonts], canal: channel || null };
  return { ok: !errores.length, tipo: 'carrusel', errores, avisos, metricas };
}

module.exports = { LAYOUTS, layoutTexts, makeBackground, normBg, exportSlides, slideProject, lintCarousel, uid };
