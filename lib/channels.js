// Estilo base de cada canal de Noctguion (canales/_caplis.md §8) para vídeos y carruseles.
// Lo usan las operaciones `apply_style` y `set_carousel` (con `canal`) y el montaje de carruseles desde receta.
// Papeles de texto: titular, apoyo, clave (la palabra/dato que se destaca) y firma.
const CHANNELS = {
  nefralis: {
    name: 'Nefralis', handle: '@Nefralis', look: 'epico', fonts: ['Georgia', 'Segoe UI'],
    titular: { font: 'Georgia', color: 'f2e6c9', outline: '000000', anim: 'pop', size: 70 },
    apoyo: { font: 'Segoe UI', color: 'ffffff', outline: '000000', anim: 'fade', size: 40 },
    clave: { font: 'Georgia', color: 'c9a45c', outline: '000000', anim: 'zoom' },
    firma: { font: 'Segoe UI', color: 'f2e6c9', outline: '000000', anim: 'fade', size: 32 },
    carousel: { bg: { gradient: ['14110c', '2b2418'] }, accent: 'c9a45c', muted: 'd8ccb0', boxDark: '000000', cta: 'Guárdalo para releerlo · Síguenos para más' },
    transitions: ['fadewhite', 'smoothup', 'zoomin', 'hblur', 'fadeblack'],
  },
  solrak: {
    name: 'Solrak', handle: '@Solrak', look: 'frio', fonts: ['Bahnschrift', 'Consolas'],
    titular: { font: 'Bahnschrift', color: '39e6ff', outline: '07080b', anim: 'pop', size: 66 },
    apoyo: { font: 'Consolas', color: 'ffffff', outline: '07080b', anim: 'fade', size: 38 },
    clave: { font: 'Bahnschrift', color: 'f05a12', outline: '07080b', anim: 'zoom' },
    firma: { font: 'Consolas', color: '39e6ff', outline: '07080b', anim: 'fade', size: 30 },
    carousel: { bg: { gradient: ['07080b', '0d1b26'] }, accent: 'f05a12', muted: '9fdcea', boxDark: '07080b', cta: 'Guarda este post · Sígueme para más experimentos' },
    transitions: ['smoothleft', 'smoothright', 'pixelize', 'hblur', 'zoomin', 'wipeup'],
  },
  mrowl: {
    name: 'Mr Owl', handle: '@MrOwl', look: 'terror', fonts: ['Georgia', 'Consolas'],
    titular: { font: 'Georgia', color: 'e8e2d0', outline: '000000', anim: 'fade', size: 62 },
    apoyo: { font: 'Georgia', color: 'd9d4c7', outline: '000000', anim: 'fade', size: 40 },
    clave: { font: 'Georgia', color: 'e8e2d0', outline: '000000', anim: 'blur' },
    firma: { font: 'Georgia', color: 'd9d4c7', outline: '000000', anim: 'fade', size: 30 },
    carousel: { bg: { gradient: ['050505', '1a1714'] }, accent: 'b3392f', muted: 'bdb6a6', boxDark: '000000', cta: 'Si te ha pasado, cuéntalo en comentarios' },
    transitions: ['fadeblack', 'dissolve'],
  },
  solrakroblox: { // Solrak · línea Roblox (28/11/2026): vídeos de los juegos del usuario, coloridos y animados; cierre = contraportada de Solrak
    name: 'Solrak · Roblox', handle: '@Solrak_', look: 'vivo', fonts: ['Lilita One', 'Segoe UI Black'],
    titular: { font: 'Lilita One', color: 'ffd400', outline: '1b1030', anim: 'bounce', size: 74 },
    apoyo: { font: 'Lilita One', color: 'ffffff', outline: '1b1030', anim: 'pop', size: 44 },
    clave: { font: 'Lilita One', color: 'ff3f8e', outline: '1b1030', anim: 'zoom' },
    firma: { font: 'Lilita One', color: '39e6ff', outline: '1b1030', anim: 'pop', size: 34 },
    carousel: { bg: { gradient: ['5b21b6', 'db2777'] }, accent: 'ffd400', muted: 'ffffff', boxDark: '1b1030', cta: '¡Búscalo en Roblox!' },
    transitions: ['zoomin', 'smoothup', 'circleopen', 'slideleft'],
  },
  axoloco: { // ARCHIVADO (28/11/2026) — canal infantil (para niños): colores de Axo el ajolote, letra gorda y redonda
    name: 'AXOLOCO', handle: '@AXOLOCO', look: 'vivo', fonts: ['Lilita One', 'Segoe UI Black'],
    titular: { font: 'Lilita One', color: 'ffd400', outline: '1b1030', anim: 'bounce', size: 74 },
    apoyo: { font: 'Lilita One', color: 'ffffff', outline: '1b1030', anim: 'pop', size: 44 },
    clave: { font: 'Lilita One', color: 'ff3f8e', outline: '1b1030', anim: 'zoom' },
    firma: { font: 'Lilita One', color: 'ff9ecb', outline: '1b1030', anim: 'pop', size: 34 },
    carousel: { bg: { gradient: ['12c2c9', 'ff9ecb'] }, accent: 'ffd400', muted: 'ffffff', boxDark: '1b1030', cta: '¡Búscalo en Roblox!' },
    transitions: ['zoomin', 'smoothup', 'circleopen', 'slideleft'],
  },
};
const DEFAULT = {
  name: 'Noctcut', look: 'none', fonts: ['Segoe UI Black', 'Segoe UI'],
  titular: { font: 'Segoe UI Black', color: 'ffffff', outline: '000000', anim: 'pop', size: 70 },
  apoyo: { font: 'Segoe UI', color: 'ffffff', outline: '000000', anim: 'fade', size: 40 },
  clave: { font: 'Segoe UI Black', color: 'ffd84a', outline: '000000', anim: 'zoom' },
  firma: { font: 'Segoe UI', color: 'ffffff', outline: '000000', anim: 'fade', size: 30 },
  carousel: { bg: { gradient: ['111318', '23262f'] }, accent: 'ffd84a', muted: 'c9ccd6', boxDark: '000000', cta: 'Guárdalo y compártelo' },
  transitions: ['slideleft'],
};
const key = (c) => String(c || '').toLowerCase().replace(/[^a-z]/g, '');
const channel = (c) => CHANNELS[key(c)] || null;
const styleOf = (c) => channel(c) || DEFAULT;

// Papel de un texto: el que tenga, o se deduce por plantilla/tamaño.
function roleOf(t) {
  if (t.role) return t.role;
  if (t.template === 'etiqueta' || /^[@#]|·/.test(String(t.text || '')) && (t.size || 64) <= 36) return 'firma';
  return (t.size || 64) >= 56 ? 'titular' : 'apoyo';
}

// Canal al que pertenece un proyecto (para agrupar): viralis.canal, el del carrusel, su carpeta o el prefijo del nombre.
function projectChannel(project, file = '') {
  const cands = [project && project.viralis && project.viralis.canal, project && project.carousel && project.carousel.canal];
  for (const c of cands) if (c && channel(c)) return key(c) === 'solrakroblox' || key(c) === 'axoloco' ? 'solrak' : key(c);
  const hay = ((project && project.name) || '') + ' ' + file;
  for (const [k, v] of Object.entries(CHANNELS)) if (new RegExp('(^|[\\/ _-])' + v.name.replace(' ', '\s*') + '([\\/ _-]|$)', 'i').test(hay)) return k;
  return null;
}

module.exports = { CHANNELS, DEFAULT, channel, styleOf, roleOf, key, projectChannel };
