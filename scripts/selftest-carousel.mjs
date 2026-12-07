// Comprobación de carruseles y publicación (v0.3): receta → proyecto, operaciones de diapositiva, textos pegados a su
// plano, estilos de canal, lint de carrusel, exportación a imágenes y paquete de subida. Sin ventana.
import { createRequire } from 'module';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
const require = createRequire(import.meta.url);
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'caplis-car-'));
process.env.CAPLIS_GEN = tmp;

let fail = 0;
const ok = (c, m) => { console.log((c ? '  OK   ' : ' FALLA ') + m); if (!c) fail++; };
const S = require(path.join(root, 'lib', 'shared.js'));
const { buildProject } = require(path.join(root, 'lib', 'project.js'));
const { applyOps, describe } = require(path.join(root, 'lib', 'ops.js'));
const { lint } = require(path.join(root, 'lib', 'lint.js'));
const { exportSlides } = require(path.join(root, 'lib', 'carousel.js'));
const { packageProject, captionText } = require(path.join(root, 'lib', 'publish.js'));

try {
  ok(S.wrapText('uno dos tres cuatro cinco seis', 9) === 'uno dos\ntres\ncuatro\ncinco\nseis', 'wrapText parte por palabras');
  const spec = {
    name: 'Test carrusel', canal: 'nefralis', carousel: { platform: 'instagram', handle: '@test' },
    slides: [
      { layout: 'portada', kicker: 'PRUEBA', title: 'Un gancho corto', body: 'subtítulo' },
      { layout: 'lista', title: 'Tres cosas', items: ['una', 'dos', 'tres'] },
      { layout: 'dato', number: '85 %', body: 'de algo' },
      { layout: 'cta', title: '¿Te sirvió?', body: 'Guárdalo y síguenos' },
    ],
    publicacion: { titulo: 'Título', descripcion: 'Texto de la publicación #ya', hashtags: ['uno', '#dos', 'uno', 'ya'] },
  };
  let p = await buildProject(spec, tmp);
  ok(p.settings.width === 1080 && p.settings.height === 1350 && p.carousel.platform === 'instagram', 'receta → carrusel 1080×1350');
  ok(p.video.length === 4 && p.video.every((c) => c.out - c.in === 3), '4 diapositivas de 3 s');
  ok(p.texts.length >= 8 && p.texts.every((t) => t.clip), 'las maquetas crean textos pegados a su diapositiva');
  ok(p.carousel.canal === 'nefralis' && p.texts.some((t) => t.font === 'Georgia'), 'estilo del canal Nefralis aplicado');
  ok(JSON.stringify(p.publicacion.hashtags) === '["#uno","#dos","#ya"]', 'hashtags normalizados y sin duplicados');
  ok(captionText(p.publicacion) === 'Texto de la publicación #ya\n\n#uno #dos', 'descripción lista para pegar (sin repetir hashtags)');
  const auto = S.autoTexts(p);
  ok(auto.filter((t) => /^\d+\/4$/.test(t.text)).length === 4 && auto.some((t) => t.text === '@test') && auto.some((t) => /Desliza/.test(t.text)), 'contador, firma y «Desliza →» automáticos');

  const id2 = p.video[1].id, id3 = p.video[2].id;
  ({ project: p } = await applyOps(p, [{ op: 'move_slide', id: id3, index: 1 }]));
  const tx3 = p.texts.filter((t) => t.clip === id3);
  ok(tx3.every((t) => Math.abs(t.start - 3) < 1e-6 && Math.abs(t.end - 6) < 1e-6), 'al mover una diapositiva, sus textos van con ella');
  ({ project: p } = await applyOps(p, [{ op: 'update_slide', id: id2, title: 'Cambiado', dur: 4 }]));
  ok(p.texts.some((t) => t.clip === id2 && t.text === 'Cambiado') && !p.texts.some((t) => t.text === 'Tres cosas'), 'update_slide rehace la maqueta');
  ok(p.texts.filter((t) => t.clip === id2).every((t) => Math.abs(t.end - t.start - 4) < 1e-6), 'cambiar la duración estira sus textos');
  ({ project: p } = await applyOps(p, [{ op: 'add_text', slide: 0, text: 'extra', start: 0.5 }]));
  const ex = p.texts.find((t) => t.text === 'extra');
  ok(ex && ex.clip === p.video[0].id && ex.start === 0.5 && ex.end === 3, 'add_text con slide: tiempos relativos a la diapositiva');
  ({ project: p } = await applyOps(p, [{ op: 'remove_slide', id: id3 }]));
  ok(!p.texts.some((t) => t.clip === id3) && p.video.length === 3, 'al quitar una diapositiva se van sus textos');
  ({ project: p } = await applyOps(p, [{ op: 'set_carousel', platform: 'tiktok' }]));
  ok(p.settings.height === 1920 && p.texts.filter((t) => t.gen).every((t) => t.y <= 0.74), 'cambio a TikTok: tamaño y maquetas dentro de su zona segura');
  ({ project: p } = await applyOps(p, [{ op: 'apply_style', canal: 'solrak' }]));
  ok(p.carousel.canal === 'solrak' && p.texts.some((t) => t.font === 'Bahnschrift'), 'apply_style cambia al estilo de Solrak');
  ok(describe(p).carousel.slides.length === 3, 'describe() resume las diapositivas');

  const r = lint(p);
  ok(r.tipo === 'carrusel' && Array.isArray(r.errores), 'lint usa las reglas de carrusel');
  const bad = lint({ ...p, video: p.video.slice(0, 1) });
  ok(!bad.ok && bad.errores.some((e) => /al menos 2/.test(e)), 'lint: un carrusel de 1 diapositiva es error');

  const ex1 = await exportSlides(p, path.join(tmp, 'car'), { format: 'jpg' });
  ok(ex1.count === 3 && ex1.files.every((f) => fs.statSync(f).size > 5000) && fs.existsSync(ex1.sheet), 'exporta 3 imágenes + hoja de contacto');
  const pk = await packageProject(p, path.join(tmp, 'pub'), { video: false });
  ok(fs.existsSync(pk.descripcion) && fs.existsSync(pk.portada) && pk.carrusel.length === 3, 'paquete de subida: descripción, portada y diapositivas');
} catch (e) { ok(false, 'excepción: ' + (e.stack || e.message)); }

try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
console.log(fail ? `\n${fail} FALLO(S)` : '\nTODO OK (carruseles y publicación)');
process.exit(fail ? 1 : 0);
