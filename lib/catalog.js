// Repertorio de Noctcut: looks de color, ajustes, movimientos, efectos de impacto, transiciones, efectos de audio y
// plantillas de texto. Lo usan el editor (paneles), la exportación (ffmpeg) y el conector (`catalog`) para que
// Claude Code sepa qué puede usar al montar o retocar un proyecto.

// Looks de color: ajustes base que se suman a los del clip.
const LOOKS = {
  none:      { name: 'Natural', fx: {} },
  cine:      { name: 'Cine', fx: { contrast: 1.12, saturation: 0.9, temp: 0.15, vignette: 0.35 } },
  calido:    { name: 'Cálido', fx: { temp: 0.45, saturation: 1.08, brightness: 0.02 } },
  frio:      { name: 'Frío', fx: { temp: -0.45, saturation: 0.95 } },
  drama:     { name: 'Drama', fx: { contrast: 1.3, saturation: 0.8, brightness: -0.04, vignette: 0.55 } },
  epico:     { name: 'Épico', fx: { contrast: 1.22, saturation: 1.15, temp: 0.2, vignette: 0.4, sharpen: 0.4 } },
  bn:        { name: 'Blanco y negro', fx: { saturation: 0, contrast: 1.15 } },
  noir:      { name: 'Noir', fx: { saturation: 0, contrast: 1.45, brightness: -0.06, vignette: 0.7, grain: 0.35 } },
  vintage:   { name: 'Vintage', fx: { sepia: 0.45, contrast: 0.92, saturation: 0.85, grain: 0.4, vignette: 0.45 } },
  sepia:     { name: 'Sepia', fx: { sepia: 0.9, contrast: 1.05 } },
  vivo:      { name: 'Vivo', fx: { saturation: 1.45, contrast: 1.08 } },
  desvaido:  { name: 'Desvaído', fx: { saturation: 0.6, contrast: 0.85, brightness: 0.05 } },
  terror:    { name: 'Terror', fx: { saturation: 0.35, temp: -0.35, contrast: 1.25, brightness: -0.08, vignette: 0.75, grain: 0.3 } },
  neon:      { name: 'Neón', fx: { saturation: 1.6, contrast: 1.2, hue: 20, temp: -0.2 } },
  sueno:     { name: 'Sueño', fx: { blur: 0.12, brightness: 0.06, saturation: 1.1, temp: 0.2 } },
  vhs:       { name: 'VHS', fx: { saturation: 1.2, contrast: 0.95, grain: 0.6, blur: 0.06, temp: 0.1 } },
  // 28/11/2026
  pop:       { name: 'Pop / dibujo animado', fx: { saturation: 1.7, contrast: 1.15, brightness: 0.03, sharpen: 0.35 } },
  dorado:    { name: 'Dorado', fx: { temp: 0.55, saturation: 1.15, contrast: 1.12, vignette: 0.3 } },
  tealorange:{ name: 'Teal & orange (cine)', fx: { temp: 0.25, hue: -8, saturation: 1.2, contrast: 1.18, vignette: 0.25 } },
  pastel:    { name: 'Pastel', fx: { saturation: 0.75, contrast: 0.82, brightness: 0.1, temp: 0.1 } },
  atardecer: { name: 'Atardecer', fx: { temp: 0.7, hue: -12, saturation: 1.25, contrast: 1.05 } },
  hielo:     { name: 'Hielo', fx: { temp: -0.8, saturation: 0.8, brightness: 0.05, contrast: 1.1 } },
  matrix:    { name: 'Matrix', fx: { hue: 75, saturation: 0.9, contrast: 1.3, brightness: -0.05, grain: 0.25 } },
  retro80:   { name: 'Retro 80', fx: { hue: -25, saturation: 1.5, contrast: 1.1, grain: 0.3, vignette: 0.35 } },
  comic:     { name: 'Cómic', fx: { saturation: 1.55, contrast: 1.45, sharpen: 0.7 } },
  lavado:    { name: 'Lavado (doc)', fx: { saturation: 0.7, contrast: 1.05, temp: -0.1, grain: 0.15 } },
};

// Ajustes de un clip (todos opcionales). Rango y valor neutro.
const ADJUST = {
  brightness: { name: 'Brillo', min: -0.5, max: 0.5, def: 0, step: 0.01 },
  contrast:   { name: 'Contraste', min: 0.3, max: 2, def: 1, step: 0.01 },
  saturation: { name: 'Saturación', min: 0, max: 2.5, def: 1, step: 0.01 },
  temp:       { name: 'Temperatura', min: -1, max: 1, def: 0, step: 0.01 },
  hue:        { name: 'Tono', min: -180, max: 180, def: 0, step: 1 },
  sepia:      { name: 'Sepia', min: 0, max: 1, def: 0, step: 0.01 },
  vignette:   { name: 'Viñeta', min: 0, max: 1, def: 0, step: 0.01 },
  blur:       { name: 'Desenfoque', min: 0, max: 1, def: 0, step: 0.01 },
  grain:      { name: 'Grano', min: 0, max: 1, def: 0, step: 0.01 },
  sharpen:    { name: 'Nitidez', min: 0, max: 1, def: 0, step: 0.01 },
};

// Movimiento de cámara dentro del clip (Ken Burns, sacudida…). amount = intensidad (0.02–0.5).
const MOTIONS = {
  none:      { name: 'Sin movimiento' },
  zoomin:    { name: 'Acercar despacio', amount: 0.15 },
  zoomout:   { name: 'Alejar despacio', amount: 0.15 },
  panleft:   { name: 'Paneo a la izquierda', amount: 0.12 },
  panright:  { name: 'Paneo a la derecha', amount: 0.12 },
  panup:     { name: 'Paneo arriba', amount: 0.12 },
  pandown:   { name: 'Paneo abajo', amount: 0.12 },
  shake:     { name: 'Cámara en mano', amount: 0.25 },
  pulse:     { name: 'Latido (zoom rítmico)', amount: 0.06 },
  punchin:   { name: 'Golpe de zoom al entrar', amount: 0.2 },
  diagonal:  { name: 'Paneo en diagonal', amount: 0.14 },
  zoomrapido:{ name: 'Zoom rápido (frena al final)', amount: 0.25 },
  rebote:    { name: 'Rebote al entrar', amount: 0.18 },
  respira:   { name: 'Respiración lenta', amount: 0.05 },
};

// Efectos de impacto en el tiempo (afectan a toda la imagen en [start, start+dur]).
const IMPACTS = {
  flash:   { name: 'Flash blanco', dur: 0.25, intensity: 0.9 },
  negro:   { name: 'Golpe a negro', dur: 0.3, intensity: 1 },
  shake:   { name: 'Sacudida', dur: 0.5, intensity: 0.6 },
  punch:   { name: 'Zoom golpe', dur: 0.4, intensity: 0.5 },
  glitch:  { name: 'Glitch', dur: 0.35, intensity: 0.7 },
  rgb:     { name: 'Separación RGB', dur: 0.5, intensity: 0.5 },
  bn:      { name: 'Blanco y negro', dur: 1.5, intensity: 1 },
  invert:  { name: 'Negativo', dur: 0.15, intensity: 1 },
  blur:    { name: 'Desenfoque', dur: 0.6, intensity: 0.6 },
  viñeta:  { name: 'Túnel (viñeta fuerte)', dur: 1.2, intensity: 0.8 },
  flashamarillo: { name: 'Flash amarillo', dur: 0.25, intensity: 0.8, color: 'ffd400' },
  flashrosa:     { name: 'Flash rosa', dur: 0.25, intensity: 0.75, color: 'ff3f8e' },
  flashcian:     { name: 'Flash cian', dur: 0.25, intensity: 0.75, color: '39e6ff' },
  flashrojo:     { name: 'Flash rojo (suave)', dur: 0.2, intensity: 0.5, color: 'e01b24' },
  saturado:      { name: 'Subidón de color', dur: 0.6, intensity: 0.7 },
  arcoiris:      { name: 'Arcoíris (cambio de tono)', dur: 0.8, intensity: 0.8 },
  oscurecer:     { name: 'Oscurecer (foco)', dur: 1.2, intensity: 0.5 },
  calor:         { name: 'Golpe de calor', dur: 0.8, intensity: 0.7 },
};

// Transiciones de entrada de un clip (nombres de xfade de ffmpeg).
const TRANSITIONS = {
  none: 'Corte', fade: 'Fundido encadenado', fadeblack: 'Fundido a negro', fadewhite: 'Fundido a blanco (flash)',
  dissolve: 'Disolver', fadegrays: 'Fundido en grises', fadefast: 'Fundido rápido', fadeslow: 'Fundido lento',
  wipeleft: 'Barrido ←', wiperight: 'Barrido →', wipeup: 'Barrido ↑', wipedown: 'Barrido ↓',
  slideleft: 'Deslizar ←', slideright: 'Deslizar →', slideup: 'Deslizar ↑', slidedown: 'Deslizar ↓',
  smoothleft: 'Empuje suave ←', smoothright: 'Empuje suave →', smoothup: 'Empuje suave ↑', smoothdown: 'Empuje suave ↓',
  coverleft: 'Cubrir ←', coverright: 'Cubrir →', revealleft: 'Revelar ←', revealright: 'Revelar →',
  circleopen: 'Círculo abre', circleclose: 'Círculo cierra', circlecrop: 'Iris', rectcrop: 'Rectángulo',
  vertopen: 'Puertas verticales', horzopen: 'Puertas horizontales', radial: 'Radial (reloj)',
  zoomin: 'Zoom de entrada', pixelize: 'Pixelar', hblur: 'Desenfoque horizontal', distance: 'Distorsión',
  squeezeh: 'Aplastar horizontal', squeezev: 'Aplastar vertical', diagtl: 'Diagonal ↖', diagbr: 'Diagonal ↘',
  hlslice: 'Persiana ←', hrslice: 'Persiana →', hlwind: 'Viento ←', hrwind: 'Viento →',
};
// Compatibilidad con proyectos antiguos.
const TRANSITION_ALIAS = { crossfade: 'fade' };

// Efectos de audio por clip (ffmpeg en la exportación; WebAudio en la vista previa).
const AUDIO_FX = {
  none:      { name: 'Sin efecto', ff: '' },
  telefono:  { name: 'Teléfono', ff: 'highpass=f=320,lowpass=f=3300,acompressor=threshold=0.1:ratio=4' },
  radio:     { name: 'Radio antigua', ff: 'highpass=f=500,lowpass=f=4200,acompressor=threshold=0.08:ratio=6,volume=1.3' },
  bajo_agua: { name: 'Bajo el agua', ff: 'lowpass=f=420,volume=1.4' },
  lejano:    { name: 'Lejano / otra sala', ff: 'lowpass=f=1600,aecho=0.8:0.6:60:0.3,volume=0.9' },
  eco:       { name: 'Eco', ff: 'aecho=0.8:0.7:220|440:0.35|0.2' },
  sala:      { name: 'Reverb sala', ff: 'aecho=0.8:0.85:35|67|113:0.32|0.24|0.16' },
  catedral:  { name: 'Reverb catedral', ff: 'aecho=0.8:0.9:400|780|1200:0.38|0.28|0.18' },
  graves:    { name: 'Más graves', ff: 'bass=g=8:f=90' },
  brillo:    { name: 'Más brillo', ff: 'treble=g=6:f=5000' },
  megafono:  { name: 'Megáfono', ff: 'highpass=f=700,lowpass=f=3000,acrusher=bits=10:mix=0.4,volume=1.4' },
  robot:     { name: 'Robot', ff: 'aphaser=type=t:speed=2:decay=0.6,acrusher=bits=8:mix=0.3' },
  estadio:   { name: 'Estadio / pabellón', ff: 'aecho=0.8:0.88:90|180|310:0.3|0.22|0.14,bass=g=3:f=110' },
  lofi:      { name: 'Lo-fi', ff: 'highpass=f=120,lowpass=f=3800,acrusher=bits=12:mix=0.25' },
  vintage:   { name: 'Disco antiguo', ff: 'highpass=f=250,lowpass=f=5000,volume=1.15' },
  potente:   { name: 'Más pegada (compresión)', ff: 'acompressor=threshold=0.12:ratio=5:attack=5:release=80:makeup=2' },
  susurro:   { name: 'Íntimo / cercano', ff: 'highpass=f=90,treble=g=3:f=6000,bass=g=2:f=150' },
  // 28/11/2026
  limpiar:   { name: 'Limpiar voz (ruido + sibilantes)', ff: 'highpass=f=80,afftdn=nr=12:nf=-42,deesser=i=0.35,equalizer=f=3200:t=q:w=1.2:g=2' },
  locutor:   { name: 'Voz de locutor (radio FM)', ff: 'highpass=f=70,equalizer=f=120:t=q:w=1:g=3,equalizer=f=3500:t=q:w=1.4:g=3,acompressor=threshold=0.09:ratio=4:attack=6:release=120:makeup=2,deesser=i=0.3' },
  terror:    { name: 'Terror (grave + reverb oscura)', ff: 'asetrate=48000*0.86,aresample=48000,atempo=1.163,lowpass=f=5200,aecho=0.8:0.85:120|260|430:0.32|0.22|0.14' },
  fantasma:  { name: 'Fantasma (susurro etéreo)', ff: 'highpass=f=300,aecho=0.7:0.9:500|1000:0.4|0.25,aphaser=in_gain=0.6:out_gain=0.9:delay=3:decay=0.5:speed=0.3,volume=1.2' },
  tension:   { name: 'Tensión (trémolo)', ff: 'tremolo=f=6:d=0.55' },
  ancho:     { name: 'Más ancho (estéreo)', ff: 'extrastereo=m=1.8,alimiter=limit=0.95:level=false' },
  boom:      { name: 'Boom (subgrave de cine)', ff: 'bass=g=10:f=55:w=0.6,lowpass=f=9000,acompressor=threshold=0.2:ratio=3:attack=2:release=200' },
  chipmunk:  { name: 'Voz aguda (gracioso)', ff: 'asetrate=48000*1.3,aresample=48000,atempo=0.77' },
  monstruo:  { name: 'Voz de monstruo', ff: 'asetrate=48000*0.72,aresample=48000,atempo=1.389,bass=g=5:f=100' },
};

// Master final de audio (toda la mezcla, al exportar). Un short suena «profesional» cuando llega a ~-14 LUFS con
// picos <= -1 dBTP: es a lo que YouTube normaliza. glue = compresión suave que «pega» voz, música y efectos.
const MASTERS = {
  none:   { name: 'Sin master (tal cual)', lufs: null },
  shorts: { name: 'Shorts / redes (-14 LUFS)', lufs: -14, tp: -1.0, glue: true },
  fuerte: { name: 'Fuerte y con pegada (-12 LUFS)', lufs: -12, tp: -1.0, glue: true, punch: true },
  suave:  { name: 'Suave / narración (-16 LUFS)', lufs: -16, tp: -1.5, glue: true },
  cine:   { name: 'Cine / terror (-18 LUFS, más rango)', lufs: -18, tp: -1.5, glue: false, lra: 14 },
};
function masterFilters(m) {
  const k = typeof m === 'string' ? m : (m && m.preset) || 'none';
  const M = MASTERS[k]; if (!M || M.lufs == null) return [];
  const f = [];
  if (M.glue) f.push('acompressor=threshold=-20dB:ratio=2:attack=25:release=250:knee=4:makeup=1');
  if (M.punch) f.push('equalizer=f=90:t=q:w=1:g=1.5', 'equalizer=f=4000:t=q:w=1.5:g=1');
  f.push(`loudnorm=I=${M.lufs}:TP=${M.tp}:LRA=${M.lra || 9}`, 'aresample=48000', `alimiter=limit=${Math.pow(10, (M.tp - 0.2) / 20).toFixed(3)}:level=false`);
  return f;
}

// Plantillas de texto en pantalla.
const TEXT_TEMPLATES = {
  titulo:    { name: 'Título grande', text: 'Tu título', size: 110, x: 0.5, y: 0.45, color: 'ffffff', outline: '000000', anim: 'pop', dur: 3 },
  lower:     { name: 'Rótulo inferior', text: 'Nombre Apellido', size: 48, x: 0.27, y: 0.85, color: 'ffffff', outline: '000000', anim: 'slide', dur: 4 },
  impacto:   { name: 'Impacto', text: '¡WOW!', size: 150, x: 0.5, y: 0.5, color: 'ffd84a', outline: '000000', anim: 'bounce', dur: 1.5, font: 'Impact' },
  etiqueta:  { name: 'Etiqueta', text: 'ETIQUETA', size: 34, x: 0.14, y: 0.09, color: '5ef0c0', outline: '000000', anim: 'fade', dur: 4 },
  cita:      { name: 'Cita', text: '“Una frase que se recuerde”', size: 64, x: 0.5, y: 0.5, color: 'ffffff', outline: '000000', anim: 'fade', italic: true, dur: 4, font: 'Georgia' },
  simple:    { name: 'Texto simple', text: 'Texto', size: 64, x: 0.5, y: 0.5, color: 'ffffff', outline: '000000', anim: 'fade', dur: 3 },
  caja:      { name: 'Caja (fondo)', text: 'Dato clave', size: 58, x: 0.5, y: 0.72, color: '111111', outline: '000000', box: 'ffd84a', anim: 'pop', dur: 3 },
  maquina:   { name: 'Máquina de escribir', text: 'Escribiendo…', size: 60, x: 0.5, y: 0.5, color: 'ffffff', outline: '000000', anim: 'typewriter', dur: 4, font: 'Consolas' },
  neon:      { name: 'Neón', text: 'NEÓN', size: 120, x: 0.5, y: 0.45, color: 'ffffff', outline: 'ff2fd0', glow: true, anim: 'flicker', dur: 3 },
  contador:  { name: 'Cifra / contador', text: '1.000.000', size: 140, x: 0.5, y: 0.5, color: 'ffffff', outline: '000000', anim: 'zoom', dur: 2.5, font: 'Impact' },
  subtitulo: { name: 'Subtítulo con caja', text: 'Frase del vídeo', size: 52, x: 0.5, y: 0.82, color: 'ffffff', outline: '000000', box: '000000', anim: 'fade', dur: 3 },
  terror:    { name: 'Terror', text: 'NO MIRES', size: 120, x: 0.5, y: 0.5, color: 'e8e2d0', outline: '3a0000', anim: 'shake', dur: 2, font: 'Georgia' },
  onomatopeya: { name: 'Onomatopeya (¡ZAS!)', text: '¡ZAS!', size: 150, x: 0.5, y: 0.42, color: 'ffd400', outline: '1b1030', anim: 'bounce', dur: 0.9, font: 'Lilita One' },
  bocadillo: { name: 'Bocadillo', text: '¡Vamos!', size: 54, x: 0.5, y: 0.3, color: '1b1030', outline: 'ffffff', box: 'ffffff', anim: 'pop', dur: 1.8, font: 'Lilita One' },
  cta_roblox:{ name: 'Búscalo en Roblox', text: '¡BÚSCALO EN ROBLOX!', size: 60, x: 0.5, y: 0.74, color: 'ffffff', outline: '1b1030', box: 'db2777', anim: 'pop', dur: 3, font: 'Lilita One' },
  marcador:  { name: 'Marcador', text: '2 - 1', size: 96, x: 0.5, y: 0.12, color: 'ffffff', outline: '1b1030', box: '1b1030', anim: 'drop', dur: 3, font: 'Lilita One' },
  pregunta:  { name: 'Pregunta gancho', text: '¿QUIÉN GANA?', size: 110, x: 0.5, y: 0.2, color: 'ffd400', outline: '1b1030', anim: 'bounce', dur: 2, font: 'Lilita One' },
  dato:      { name: 'Dato con caja', text: '37 de 40', size: 80, x: 0.5, y: 0.62, color: '07080b', outline: '07080b', box: '39e6ff', anim: 'zoom', dur: 2.2, font: 'Bahnschrift' },
};
const TEXT_ANIMS = {
  none: 'Sin animación', fade: 'Fundido', pop: 'Pop', bounce: 'Rebote', slide: 'Subir', drop: 'Caer', zoom: 'Zoom desde grande',
  blur: 'Enfocar', typewriter: 'Máquina de escribir', flicker: 'Parpadeo', shake: 'Temblor', wide: 'Expandir letras',
};
const FONTS = ['Arial', 'Arial Black', 'Impact', 'Segoe UI', 'Segoe UI Black', 'Bahnschrift', 'Georgia', 'Times New Roman', 'Consolas', 'Trebuchet MS', 'Verdana', 'Comic Sans MS', 'Lilita One'];

function catalog() {
  const map = (o, f = (v) => v.name || v) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, f(v)]));
  return {
    looks: map(LOOKS),
    adjust: ADJUST,
    motions: map(MOTIONS, (v) => ({ name: v.name, amount: v.amount })),
    impacts: map(IMPACTS, (v) => ({ name: v.name, dur: v.dur, intensity: v.intensity })),
    transitions: TRANSITIONS,
    audioFx: map(AUDIO_FX),
    masters: Object.fromEntries(Object.entries(MASTERS).map(([k, v]) => [k, v.name])),
    textTemplates: map(TEXT_TEMPLATES, (v) => ({ name: v.name, anim: v.anim, size: v.size })),
    textAnims: TEXT_ANIMS,
    fonts: FONTS,
    audioRoles: { voice: 'Voz', music: 'Música (ducking opcional)', sfx: 'Efecto', ambience: 'Ambiente' },
  };
}

// Ajustes efectivos de un clip: look + ajustes propios encima.
function effectiveFx(fx) {
  if (!fx) return null;
  const base = (LOOKS[fx.look] || LOOKS.none).fx;
  const out = { ...base };
  for (const k of Object.keys(ADJUST)) if (fx[k] != null) {
    // Los ajustes del clip se combinan con el look (multiplicativos o aditivos según el parámetro).
    if (['contrast', 'saturation'].includes(k)) out[k] = (base[k] ?? 1) * fx[k];
    else out[k] = (base[k] ?? 0) + fx[k];
  }
  return out;
}

module.exports = { LOOKS, ADJUST, MOTIONS, IMPACTS, TRANSITIONS, TRANSITION_ALIAS, AUDIO_FX, MASTERS, masterFilters, TEXT_TEMPLATES, TEXT_ANIMS, FONTS, catalog, effectiveFx };
