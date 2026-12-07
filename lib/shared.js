// Código compartido entre el editor (renderer, <script>) y Node (conector, exportación):
// plataformas de carrusel, ajuste de líneas, textos automáticos del carrusel y textos «pegados» a su plano.
// Sin dependencias: se carga igual con require() que con una etiqueta <script> (window.CaplisShared).
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.CaplisShared = api;
})(typeof self !== 'undefined' ? self : this, function () {
  // Formatos de carrusel. safe = zona donde no tapa la interfaz de la app (fracciones de ancho/alto).
  const PLATFORMS = {
    instagram: { name: 'Instagram (4:5)', width: 1080, height: 1350, maxSlides: 20, captionMax: 2200, hashtagsMax: 30, safe: { top: 0.05, bottom: 0.93, left: 0.06, right: 0.94 } },
    cuadrado:  { name: 'Cuadrado (1:1)', width: 1080, height: 1080, maxSlides: 20, captionMax: 2200, hashtagsMax: 30, safe: { top: 0.05, bottom: 0.95, left: 0.06, right: 0.94 } },
    tiktok:    { name: 'TikTok (9:16)', width: 1080, height: 1920, maxSlides: 35, captionMax: 4000, hashtagsMax: 10, safe: { top: 0.1, bottom: 0.74, left: 0.06, right: 0.84 } },
    tiktok34:  { name: 'TikTok fotos (3:4)', width: 1080, height: 1440, maxSlides: 35, captionMax: 4000, hashtagsMax: 10, safe: { top: 0.07, bottom: 0.8, left: 0.06, right: 0.86 } },
  };
  const PLATFORM_ALIAS = { ig: 'instagram', insta: 'instagram', '4:5': 'instagram', feed: 'instagram', tt: 'tiktok', '9:16': 'tiktok', '3:4': 'tiktok34', fotos: 'tiktok34', '1:1': 'cuadrado', square: 'cuadrado' };
  const platformOf = (p) => PLATFORMS[PLATFORM_ALIAS[String(p || '').toLowerCase()] || String(p || '').toLowerCase()] ? (PLATFORM_ALIAS[String(p || '').toLowerCase()] || String(p || '').toLowerCase()) : null;

  const clipDur = (c) => (c.out - c.in) / (c.speed || 1);
  // Posición de cada clip de vídeo en el montaje (mismo cálculo que el editor, ops.js y la exportación).
  function layoutVideo(video) {
    const items = []; let acc = 0;
    (video || []).forEach((c, i) => {
      const d = clipDur(c); let td = 0;
      if (i > 0 && c.transition && c.transition.type && c.transition.type !== 'none') { td = Math.min(c.transition.dur || 0.5, d - 0.05, acc - 0.05); if (td <= 0.02) td = 0; }
      const start = acc - td; items.push({ c, i, start, end: start + d }); acc = start + d;
    });
    return { items, end: acc };
  }
  const clipSpans = (video) => { const m = {}; for (const it of layoutVideo(video).items) m[it.c.id] = [it.start, it.end]; return m; };

  // Textos ligados a un clip (t.clip = id): se mueven con él al reordenar/recortar y desaparecen si se borra.
  // before = clipSpans() antes del cambio. Si el texto ocupaba el plano hasta el final, sigue ocupándolo.
  function followClips(project, before) {
    const after = clipSpans(project.video);
    let changed = false;
    project.texts = (project.texts || []).filter((t) => {
      if (!t.clip) return true;
      const a = after[t.clip];
      if (!a) { changed = true; return false; }
      const b = before && before[t.clip];
      if (!b) return true;
      const toEnd = Math.abs(t.end - b[1]) < 0.02;
      const d = a[0] - b[0];
      if (Math.abs(d) > 1e-6 || (toEnd && Math.abs(a[1] - b[1]) > 1e-6)) {
        t.start = Math.round(Math.max(0, t.start + d) * 1e4) / 1e4;
        t.end = Math.round((toEnd ? a[1] : t.end + d) * 1e4) / 1e4;
        if (t.end <= t.start + 0.05) t.end = Math.min(a[1], t.start + 0.5);
        changed = true;
      }
      return true;
    });
    return changed;
  }

  // Parte un texto en líneas de como mucho `max` caracteres (respeta los saltos de línea que ya tenga).
  function wrapText(text, max) {
    const s = String(text ?? '');
    if (!max || max < 4) return s;
    return s.split('\n').map((par) => {
      const words = par.split(/\s+/).filter(Boolean); const lines = []; let cur = '';
      for (const w of words) {
        if (!cur) cur = w;
        else if ((cur + ' ' + w).length <= max) cur += ' ' + w;
        else { lines.push(cur); cur = w; }
      }
      if (cur) lines.push(cur);
      return lines.join('\n') || par;
    }).join('\n');
  }

  // Textos que el carrusel añade solo: contador «2/7», firma (@cuenta) y «Desliza →» en la portada.
  function autoTexts(project) {
    const car = project && project.carousel;
    if (!car) return [];
    const L = layoutVideo(project.video).items;
    const N = L.length; if (!N) return [];
    const st = car.style || {};
    const font = st.font2 || st.font || 'Segoe UI';
    const color = (st.muted || st.color || 'ffffff').replace('#', '');
    const outline = (st.outline || '000000').replace('#', '');
    const plat = PLATFORMS[car.platform] || PLATFORMS.instagram;
    const s = plat.safe; const out = [];
    L.forEach((it, i) => {
      const base = { start: it.start, end: it.end, anim: 'none', font, color, outline, auto: true, clip: it.c.id, bold: true };
      const skip = (it.c.note || '').match(/sin-auto|portada-limpia/i);
      if (car.counter !== false && N > 1 && !(skip && i === 0)) out.push({ ...base, id: 'auto-n-' + i, text: `${i + 1}/${N}`, size: 30, x: s.right - 0.06, y: s.top + 0.025, box: car.counterBox === false ? undefined : (st.boxDark || '000000') });
      if (car.handle) out.push({ ...base, id: 'auto-h-' + i, text: car.handle, size: 30, x: 0.5, y: s.bottom - 0.02, bold: false });
      if (car.swipe !== false && i === 0 && N > 1) out.push({ ...base, id: 'auto-s', text: car.swipeText || 'Desliza →', size: 34, x: s.right - 0.12, y: s.bottom - (car.handle ? 0.075 : 0.03), color: (st.accent || 'ffd84a').replace('#', '') });
    });
    return out;
  }

  // Textos tal y como se ven/exportan: los del usuario (con su ajuste de líneas) + los automáticos del carrusel.
  function effectiveTexts(project) {
    const own = (project.texts || []).map((t) => (t.wrap ? { ...t, text: wrapText(t.text, t.wrap) } : t));
    return own.concat(autoTexts(project));
  }

  // Índice de diapositiva/plano en el instante t (para el panel del carrusel y el conector).
  function clipIndexAt(video, t) {
    const L = layoutVideo(video).items; let k = 0;
    for (const it of L) if (t >= it.start - 1e-6) k = it.i;
    return k;
  }

  return { PLATFORMS, PLATFORM_ALIAS, platformOf, layoutVideo, clipSpans, followClips, wrapText, autoTexts, effectiveTexts, clipIndexAt };
});
