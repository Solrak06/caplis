// Paquete de subida: todo lo que hace falta para publicar en una carpeta (como lo deja Noctguion en su fase «paquete»).
//   video.mp4 (si es vídeo, o el slideshow del carrusel), carrusel/01.jpg… (si es carrusel), portada.jpg,
//   descripcion.txt (texto listo para pegar: descripción + hashtags), titulo.txt, publicacion.json y paquete.json.
const fs = require('fs');
const path = require('path');
const S = require('./shared');
const { renderProject } = require('./render');

// publicacion = { titulo, alternativas[], descripcion, hashtags[], portada_s, texto_portada, plataformas[], hora, sonido_en_app, ... }
const PUB_KEYS = ['titulo', 'alternativas', 'descripcion', 'hashtags', 'portada_s', 'texto_portada', 'plataformas', 'cuando_publicar', 'hora', 'sonido_en_app', 'comentario_fijado', 'notas', 'para_ninos'];

function normHashtags(h) {
  if (!h) return [];
  const list = Array.isArray(h) ? h : String(h).split(/[\s,]+/);
  const seen = new Set();
  return list.map((x) => String(x).trim()).filter(Boolean).map((x) => (x.startsWith('#') ? x : '#' + x).replace(/\s+/g, ''))
    .filter((x) => { const k = x.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; });
}
function mergePublish(old, o) {
  const out = { ...(old || {}) };
  for (const k of Object.keys(o || {})) {
    if (k === 'op' || k === 'file') continue;
    if (o[k] === null) delete out[k];
    else out[k] = k === 'hashtags' ? normHashtags(o[k]) : o[k];
  }
  return out;
}
// Texto para pegar en la app: la descripción y, si no los lleva ya, los hashtags al final.
function captionText(pub) {
  const d = String(pub.descripcion || '').trim();
  const tags = normHashtags(pub.hashtags).filter((t) => !d.toLowerCase().includes(t.toLowerCase()));
  return [d, tags.join(' ')].filter(Boolean).join('\n\n');
}

async function packageProject(project, outDir, { video = 'auto', quality = 'alta', images = true, format = 'jpg', onProgress = () => {}, log = () => {} } = {}) {
  fs.mkdirSync(outDir, { recursive: true });
  const pub = project.publicacion || {};
  const isCar = !!project.carousel;
  const made = { carpeta: outDir, tipo: isCar ? 'carrusel' : 'video', creado: new Date().toISOString(), version: project.version || null };
  // Textos
  fs.writeFileSync(path.join(outDir, 'descripcion.txt'), captionText(pub) + '\n', 'utf8'); made.descripcion = path.join(outDir, 'descripcion.txt');
  if (pub.titulo) { fs.writeFileSync(path.join(outDir, 'titulo.txt'), [pub.titulo, ...(pub.alternativas || [])].join('\n') + '\n', 'utf8'); made.titulo = path.join(outDir, 'titulo.txt'); }
  fs.writeFileSync(path.join(outDir, 'publicacion.json'), JSON.stringify({ ...pub, hashtags: normHashtags(pub.hashtags) }, null, 1), 'utf8');
  // Carrusel → imágenes
  if (isCar && images) {
    log('Exportando diapositivas…');
    const { exportSlides } = require('./carousel');
    const r = await exportSlides(project, path.join(outDir, 'carrusel'), { format, onProgress: (p, l) => onProgress(p * 0.5, l) });
    made.carrusel = r.files; made.hoja = r.sheet;
  }
  // Portada
  log('Portada…');
  const L = S.layoutVideo(project.video);
  if (isCar && made.carrusel && made.carrusel[0]) {
    fs.copyFileSync(made.carrusel[0], path.join(outDir, 'portada' + path.extname(made.carrusel[0])));
    made.portada = path.join(outDir, 'portada' + path.extname(made.carrusel[0]));
  } else if (L.items.length) {
    const t = Math.max(0, Math.min(L.end - 0.05, +(pub.portada_s ?? 0.4)));
    made.portada = path.join(outDir, 'portada.jpg');
    await renderProject(project, made.portada, { videoOnly: true, frameAt: t });
  }
  // Vídeo (en carrusel solo si se pide: el «slideshow» con música para TikTok/Reels)
  const wantVideo = video === true || video === 'si' || (video === 'auto' && !isCar);
  if (wantVideo && L.items.length) {
    log('Renderizando vídeo…');
    made.video = path.join(outDir, isCar ? 'carrusel.mp4' : 'video.mp4');
    const base = isCar ? 0.5 : 0;
    await renderProject(project, made.video, { quality }, (p) => onProgress(base + p * (1 - base), 'Vídeo'));
  }
  onProgress(1, 'Paquete listo');
  fs.writeFileSync(path.join(outDir, 'paquete.json'), JSON.stringify(made, null, 1), 'utf8');
  return made;
}

module.exports = { PUB_KEYS, mergePublish, normHashtags, captionText, packageProject };
