// Genera el pack de sonidos de inicio (sonidos/) solo con ffmpeg: síntesis propia, sin licencias de terceros.
//   node scripts/make-starter-sounds.mjs        (rehace todos)
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'sonidos');
const FF = process.env.CAPLIS_FFMPEG || 'ffmpeg';
const PI2 = '2*PI';

// Cada sonido: carpeta (= tipo en la biblioteca), nombre, duración y una expresión aevalsrc (o un grafo completo).
const S = [
  // ---- Transiciones
  ['transiciones', 'whoosh', 0.9, null, 'anoisesrc=d=0.9:c=pink:a=0.9,highpass=f=250,lowpass=f=4500,volume=\'pow(sin(PI*t/0.9),2.2)\':eval=frame,aphaser=in_gain=0.7:out_gain=0.9:delay=2:decay=0.5:speed=1.6'],
  ['transiciones', 'swish rapido', 0.4, null, 'anoisesrc=d=0.4:c=white:a=0.7,highpass=f=900,lowpass=f=7000,volume=\'pow(sin(PI*t/0.4),3)\':eval=frame'],
  ['transiciones', 'whoosh grave', 1.3, null, 'anoisesrc=d=1.3:c=brown:a=1,highpass=f=60,lowpass=f=1400,volume=\'1.6*pow(sin(PI*t/1.3),2)\':eval=frame'],
  ['transiciones', 'subida tension', 3, `(0.25*sin(${PI2}*(110*t+60*t*t)) + 0.18*sin(${PI2}*(220*t+120*t*t)))*pow(t/3,1.6)`, 'NOISE_RISER'],
  ['transiciones', 'bajada', 1.2, `0.5*sin(${PI2}*(900*t-330*t*t))*exp(-1.2*t)`],
  ['transiciones', 'rebobinar', 0.8, `0.35*sin(${PI2}*(1400*t-700*t*t))*(0.6+0.4*sin(${PI2}*28*t))*sin(PI*t/0.8)`],
  // ---- Golpes
  ['golpes', 'impacto', 1.0, `0.95*sin(${PI2}*(45*t+110/25*(1-exp(-25*t))))*exp(-3.2*t)`, 'PLUS_NOISE'],
  ['golpes', 'boom cine', 2.6, `0.9*sin(${PI2}*(38*t+70/9*(1-exp(-9*t))))*exp(-1.4*t)`, 'PLUS_NOISE_LONG'],
  ['golpes', 'golpe seco', 0.35, `0.9*sin(${PI2}*(90*t+260/40*(1-exp(-40*t))))*exp(-14*t)`],
  ['golpes', 'latido', 1.1, `0.9*(sin(${PI2}*55*t)*exp(-22*t) + 0.75*sin(${PI2}*50*(t-0.22))*exp(-22*(t-0.22))*gte(t,0.22))`],
  ['golpes', 'puerta', 0.6, `0.8*sin(${PI2}*(70*t+180/30*(1-exp(-30*t))))*exp(-9*t)`, 'PLUS_NOISE'],
  // ---- Interfaz y comedia
  ['interfaz', 'pop', 0.18, `0.8*sin(${PI2}*(320*t+900/60*(1-exp(-60*t))))*exp(-28*t)`],
  ['interfaz', 'clic', 0.06, `0.7*sin(${PI2}*2200*t)*exp(-90*t)`],
  ['interfaz', 'tic', 0.08, `0.6*sin(${PI2}*1500*t)*exp(-70*t)+0.25*sin(${PI2}*3100*t)*exp(-120*t)`],
  ['interfaz', 'ding', 1.6, `0.45*sin(${PI2}*1318.5*t)*exp(-2.6*t)+0.2*sin(${PI2}*2637*t)*exp(-4*t)+0.1*sin(${PI2}*3956*t)*exp(-6*t)`],
  ['interfaz', 'notificacion', 0.9, `0.4*sin(${PI2}*880*t)*exp(-9*t)*lt(t,0.15)+0.4*sin(${PI2}*1318.5*(t-0.14))*exp(-5*(t-0.14))*gte(t,0.14)`],
  ['interfaz', 'acierto', 0.9, `0.35*(sin(${PI2}*784*t)*lt(t,0.12)+sin(${PI2}*1046.5*(t-0.12))*gte(t,0.12)*lt(t,0.24)+sin(${PI2}*1568*(t-0.24))*gte(t,0.24)*exp(-4*(t-0.24)))`],
  ['interfaz', 'error', 0.5, `0.3*(sgn(sin(${PI2}*150*t))*0.6+sin(${PI2}*150*t)*0.4)*lt(mod(t,0.25),0.18)`],
  ['interfaz', 'camara foto', 0.35, null, 'anoisesrc=d=0.35:c=white:a=0.8,highpass=f=1500,volume=\'exp(-60*t)+0.8*exp(-60*(t-0.12))*gte(t,0.12)\':eval=frame'],
  ['interfaz', 'teclear', 2.2, null, 'anoisesrc=d=2.2:c=white:a=0.9,bandpass=f=3000:w=2500,volume=\'exp(-80*mod(t,0.13+0.04*sin(t*9)))*0.9\':eval=frame'],
  ['comedia', 'boing', 0.7, `0.5*sin(${PI2}*(220*t+60*sin(${PI2}*12*t)/(${PI2}*12)*${PI2}))*exp(-4*t)`],
  ['comedia', 'burbuja', 0.25, `0.5*sin(${PI2}*(500*t+1500*t*t))*sin(PI*t/0.25)`],
  ['comedia', 'fallo trombon', 1.8, `0.3*(sin(${PI2}*(233*t-30*t*t))+0.5*sin(${PI2}*(466*t-60*t*t)))*(0.7+0.3*sin(${PI2}*6*t))*min(1,8*t)*exp(-0.5*t)`],
  ['comedia', 'glitch', 0.8, `0.35*sgn(sin(${PI2}*(200+900*abs(sin(floor(t*25)*12.9898)))*t))*lt(mod(t*25,1),0.7)`],
  // ---- Música de fondo (bucles sencillos, honestos: base para practicar)
  ['musica', 'base ritmica 90bpm (bucle)', 10.6667, null, 'MUSIC_BEAT'],
  ['musica', 'ambiente tension (bucle)', 12, `0.18*sin(${PI2}*55*t)*(0.7+0.3*sin(${PI2}*t/6))+0.12*sin(${PI2}*82.4*t+2*sin(${PI2}*0.25*t))+0.07*sin(${PI2}*164.8*t)*(0.5+0.5*sin(${PI2}*t/3))`],
  ['musica', 'ambiente suave (bucle)', 12, `0.12*sin(${PI2}*261.6*t)*(0.6+0.4*sin(${PI2}*t/4))+0.1*sin(${PI2}*329.6*t)*(0.6+0.4*sin(${PI2}*t/5))+0.09*sin(${PI2}*392*t)*(0.6+0.4*sin(${PI2}*t/6))+0.08*sin(${PI2}*130.8*t)`],
];

// Base rítmica: bombo, caja y charles a 90 bpm + acordes (Am F C G), 4 compases
const beat = (() => {
  const b = 60 / 90; // negra
  const kick = `0.9*sin(${PI2}*(48*mod(t,${2 * b})+120/28*(1-exp(-28*mod(t,${2 * b})))))*exp(-7*mod(t,${2 * b}))`;
  const snare = `0.35*sin(${PI2}*190*mod(t-${b},${2 * b}))*exp(-18*mod(t-${b},${2 * b}))*gte(t,${b})`;
  const chord = (f1, f2, f3) => `(sin(${PI2}*${f1}*t)+sin(${PI2}*${f2}*t)+sin(${PI2}*${f3}*t))`;
  const bar = 4 * b;
  const ch = `0.06*(if(lt(mod(t,${4 * bar}),${bar}),${chord(220, 261.6, 329.6)},if(lt(mod(t,${4 * bar}),${2 * bar}),${chord(174.6, 220, 261.6)},if(lt(mod(t,${4 * bar}),${3 * bar}),${chord(261.6, 329.6, 392)},${chord(196, 246.9, 293.7)}))))*(0.75+0.25*cos(${PI2}*mod(t,${b})/${b}))`;
  return `${kick}+${snare}+${ch}`;
})();

fs.mkdirSync(ROOT, { recursive: true });
let n = 0;
for (const [folder, name, d, expr, graph] of S) {
  const dir = path.join(ROOT, folder); fs.mkdirSync(dir, { recursive: true });
  const out = path.join(dir, name + '.ogg');
  let args;
  const base = ['-y', '-v', 'error'];
  const enc = ['-ac', '2', '-ar', '48000', '-c:a', 'libvorbis', '-q:a', '5', out];
  if (graph && !expr && !['MUSIC_BEAT'].includes(graph)) args = [...base, '-f', 'lavfi', '-i', graph, '-af', 'alimiter=limit=0.89,afade=t=out:st=' + Math.max(0, d - 0.03) + ':d=0.03', ...enc];
  else if (graph === 'MUSIC_BEAT') {
    args = [...base, '-f', 'lavfi', '-i', `aevalsrc='${beat}':s=48000:d=${d}`, '-f', 'lavfi', '-i', `anoisesrc=d=${d}:c=white:a=0.5`,
      '-filter_complex', `[1]highpass=f=7000,volume='0.35*exp(-45*mod(t+${60 / 90 / 2},${60 / 90}))':eval=frame[h];[0][h]amix=inputs=2:normalize=0,lowpass=f=12000,alimiter=limit=0.85`, ...enc];
  } else if (graph && graph.startsWith('PLUS_NOISE') || graph === 'NOISE_RISER') {
    const nz = graph === 'NOISE_RISER' ? `anoisesrc=d=${d}:c=pink:a=0.6` : `anoisesrc=d=${d}:c=brown:a=0.9`;
    const nf = graph === 'NOISE_RISER' ? `highpass=f=400,volume='pow(t/${d},2.2)':eval=frame` : `lowpass=f=${graph === 'PLUS_NOISE_LONG' ? 500 : 1800},volume='exp(-${graph === 'PLUS_NOISE_LONG' ? 3 : 12}*t)':eval=frame`;
    args = [...base, '-f', 'lavfi', '-i', `aevalsrc='${expr}':s=48000:d=${d}`, '-f', 'lavfi', '-i', nz,
      '-filter_complex', `[1]${nf}[n];[0][n]amix=inputs=2:normalize=0,alimiter=limit=0.89`, ...enc];
  } else {
    args = [...base, '-f', 'lavfi', '-i', `aevalsrc='${expr}':s=48000:d=${d}`, '-af', 'alimiter=limit=0.89', ...enc];
  }
  try { execFileSync(FF, args, { stdio: ['ignore', 'ignore', 'pipe'] }); n++; }
  catch (e) { console.error('✗', folder, name, String(e.stderr || e.message).slice(0, 400)); }
}
fs.writeFileSync(path.join(ROOT, 'LEEME.txt'), 'Sonidos de inicio de Noctcut, sintetizados con ffmpeg (scripts/make-starter-sounds.mjs).\r\nLibres de derechos: úsalos como quieras.\r\nPara añadir los tuyos: pestaña Sonidos → «Añadir carpeta».\r\n', 'utf8');
console.log(`${n}/${S.length} sonidos en ${ROOT}`);
