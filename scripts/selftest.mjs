// Comprobacion sin ventana: carga los modulos, verifica ffmpeg/motores y arma un comando de exportacion de prueba.
import { createRequire } from 'module';
import { spawnSync } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';
const require = createRequire(import.meta.url);
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

let fail = 0;
const ok = (c, m) => { console.log((c ? '  OK   ' : ' FALLA ') + m); if (!c) fail++; };

// 1) ffmpeg presente
const f = spawnSync(process.env.CAPLIS_FFMPEG || 'ffmpeg', ['-version'], { encoding: 'utf8' });
ok(f.status === 0, 'ffmpeg disponible');
const fp = spawnSync(process.env.CAPLIS_FFPROBE || 'ffprobe', ['-version'], { encoding: 'utf8' });
ok(fp.status === 0, 'ffprobe disponible');

// 2) modulos cargan
const enhance = require(path.join(root, 'lib', 'enhance.js'));
const tts = require(path.join(root, 'lib', 'tts.js'));
const { buildExport, atempoChain } = require(path.join(root, 'lib', 'export.js'));
const subsMod = require(path.join(root, 'lib', 'subtitles.js'));
ok(typeof enhance.enhance === 'function', 'lib/enhance.js carga');
ok(typeof tts.speak === 'function', 'lib/tts.js carga');
ok(typeof buildExport === 'function', 'lib/export.js carga');

// 3) motores de mejora
const av = enhance.available();
console.log('        motores mejora:', JSON.stringify(av));
ok(av.local === true, 'motor local de mejora disponible');

// 4) TTS: motores y voces
const engines = await tts.listEngines();
console.log('        motores TTS:', engines.map((e) => e.id).join(', '));
ok(engines.length >= 1, 'al menos un motor de narracion');
try { const v = await tts.listVoices('windows'); console.log('        voces Windows:', v.length); ok(v.length >= 1, 'voces de Windows disponibles'); } catch (e) { ok(false, 'voces Windows: ' + e.message); }

// 5) atempo para velocidades extremas
ok(atempoChain(4).length === 2 && atempoChain(0.25).length === 2, 'cadena atempo para 4x y 0.25x');

// 6) construir comando de exportacion con un proyecto ficticio
const project = {
  name: 'test', settings: { width: 1920, height: 1080, fps: 30 },
  media: {
    'A.mp4': { path: 'A.mp4', kind: 'video', hasAudio: true, duration: 10 },
    'B.mp4': { path: 'B.mp4', kind: 'video', hasAudio: true, duration: 8 },
    'voz.wav': { path: 'voz.wav', kind: 'audio', hasAudio: true, duration: 6 },
    'img.png': { path: 'img.png', kind: 'image', hasAudio: false, duration: 5 },
  },
  video: [
    { id: '1', mediaId: 'A.mp4', in: 0, out: 5, speed: 1, volume: 1, muted: false },
    { id: '2', mediaId: 'img.png', in: 0, out: 3, speed: 1, volume: 1, muted: true },
    { id: '3', mediaId: 'B.mp4', in: 1, out: 7, speed: 2, volume: 1, muted: false },
  ],
  audio: [
    { id: 'a1', mediaId: 'voz.wav', in: 0, out: 6, start: 1, volume: 1, fadeIn: 0.5, fadeOut: 0.5 },
  ],
};
const { args, duration } = buildExport(project, 'out.mp4', { quality: 'normal' });
ok(args.includes('-filter_complex'), 'exportacion genera filter_complex');
ok(Math.abs(duration - (5 + 3 + 3)) < 0.01, 'duracion total correcta (' + duration.toFixed(2) + 's)');
const fc = args[args.indexOf('-filter_complex') + 1];
ok((fc.match(/concat=n=2:v=1/g) || []).length === 2, 'une 3 clips de video (plegado por pares)');
ok(fc.includes('[v2]') && fc.includes('[vc]'), 'genera las 3 pistas de video y la salida');
ok(fc.includes('amix=inputs=2'), 'mezcla audio del video + pista de voz');
ok(fc.includes('atempo'), 'aplica atempo al clip a 2x');

// 6a) imagen encima (logo), encuadre desenfoque y giro
{
  const pI = JSON.parse(JSON.stringify(project)); pI.settings.fit = 'blur'; pI.video[0].rotate = 90;
  const fcI = buildExport(pI, 'o.mp4', { images: [{ path: 'logo.png', start: 0, end: 11, x: 0.85, y: 0.12, w: 0.2, opacity: 0.8 }] }).args;
  const g = fcI[fcI.indexOf('-filter_complex') + 1];
  ok(fcI.includes('logo.png') && /overlay=x=[\d.]+-w\/2:y=[\d.]+-h\/2:enable='between\(t,0,11\)':shortest=1/.test(g) && g.includes('aa=0.8'), 'imagen encima: overlay con tiempo y opacidad');
  ok(g.includes('boxblur') && (g.match(/split=2/g) || []).length === 3, 'encuadre desenfoque en cada clip');
  ok(g.includes('transpose=1'), 'clip girado 90°');
  const gm = buildExport(project, 'o.mp4', { images: [{ path: 't.png', start: 1, end: 3, x: 0.5, y: 0.3, w: 0.4, move: 0.04 }] }).args; const gmf = gm[gm.indexOf('-filter_complex') + 1];
  ok(/max\(0\\,1-\(t-1\)\/0\.35\)/.test(gmf), 'texto con emoji (PNG) entra deslizándose');
  const gk = buildExport(project, 'o.mp4', { images: [{ path: 'cam.mp4', video: true, start: 0, end: 2, key: '00ff00' }] }).args;
  ok(gk[gk.indexOf('-filter_complex') + 1].includes('colorkey=0x00ff00:0.32:0.12'), 'vídeo encima con pantalla verde quitada');
  const gv = buildExport(project, 'o.mp4', { images: [{ path: 'cam.mp4', video: true, in: 2, start: 1, end: 4, x: 0.8, y: 0.8, w: 0.3 }] }).args; const gvf = gv[gv.indexOf('-filter_complex') + 1];
  ok(gv.includes('cam.mp4') && gvf.includes('setpts=PTS-STARTPTS+1/TB') && gvf.includes('eof_action=pass') && gv[gv.indexOf('cam.mp4') - 4] === '2', 'vídeo encima: recortado, desplazado y sin cortar el montaje');
  const pZ = JSON.parse(JSON.stringify(project)); pZ.video[0].zoom = 2; pZ.video[0].zoomX = 0.2;
  const gz = buildExport(pZ, 'o.mp4', {}).args; ok(/scale=3840:2160,crop=1920:1080:\(iw-1920\)\*0\.2/.test(gz[gz.indexOf('-filter_complex') + 1]), 'zoom fijo del clip');
}
// 6b) transicion crossfade entre clips
const projT = JSON.parse(JSON.stringify(project));
projT.video[2].transition = { type: 'crossfade', dur: 0.5 };
const rt = buildExport(projT, 'out.mp4', {});
ok(rt.args[rt.args.indexOf('-filter_complex') + 1].includes('xfade'), 'transicion xfade entre clips');
ok(Math.abs(rt.duration - (5 + 3 + 3 - 0.5)) < 0.01, 'duracion con transicion resta el solape');

// 6c) ducking: musica que baja con la voz
const projD = JSON.parse(JSON.stringify(project));
projD.media['musica.mp3'] = { path: 'musica.mp3', kind: 'audio', hasAudio: true, duration: 20 };
projD.audio = [
  { id: 'v', mediaId: 'voz.wav', in: 0, out: 6, start: 1, volume: 1, role: 'voice' },
  { id: 'mu', mediaId: 'musica.mp3', in: 0, out: 11, start: 0, volume: 0.5, role: 'music', ducking: true },
];
const fd = buildExport(projD, 'out.mp4', {}).args;
const fcd = fd[fd.indexOf('-filter_complex') + 1];
ok(fcd.includes('sidechaincompress'), 'ducking con sidechaincompress');
ok(fcd.includes('[mmix][vsc]'), 'la voz controla la musica');

// 6d) reencuadre: rellenar recortando
const projC = JSON.parse(JSON.stringify(project));
projC.settings = { width: 1080, height: 1920, fps: 30, fit: 'cover' };
projC.video[0].cropX = 0.3;
const fcc = buildExport(projC, 'out.mp4', {}).args.find((a) => a.includes('crop='));
ok(!!fcc && fcc.includes('force_original_aspect_ratio=increase') && fcc.includes('*0.3'), 'reencuadre 9:16 recorta con el centro elegido');

// 6e) textos: plantilla con animacion "subir"
const assT = subsMod.toAssTexts([{ text: 'Hola', start: 0, end: 2, x: 0.5, y: 0.8, size: 48, anim: 'slide', italic: true }], { width: 1920, height: 1080 });
ok(assT.includes('\\move(') && assT.includes('\\i1'), 'texto con animacion subir y cursiva');

// 7) validacion de filtro con ffmpeg (lavfi null, sin archivos reales)
const probe = spawnSync(process.env.CAPLIS_FFMPEG || 'ffmpeg', ['-hide_banner', '-f', 'lavfi', '-i', 'anullsrc', '-af', enhance.masterChain('medio').join(','), '-t', '0.1', '-f', 'null', '-'], { encoding: 'utf8' });
ok(probe.status === 0, 'cadena de masterizado valida en ffmpeg');
if (probe.status !== 0) console.log(probe.stderr.split('\n').slice(-5).join('\n'));

// 8) ritmo: la base de 90 BPM incluida se detecta bien; un ambiente sin golpes, con poca confianza
const beatsLib = require(path.join(root, 'lib', 'beats.js'));
const bt = await beatsLib.beats(path.join(root, 'sonidos', 'musica', 'base ritmica 90bpm (bucle).ogg'));
ok(bt && Math.abs(bt.bpm - 90) < 2 && bt.confidence >= 5, `ritmo de la base: ${bt && bt.bpm} BPM (confianza ${bt && bt.confidence})`);
const amb = await beatsLib.beats(path.join(root, 'sonidos', 'musica', 'ambiente suave (bucle).ogg'));
ok(amb && amb.confidence < 5, `ambiente sin ritmo marcado (confianza ${amb && amb.confidence})`);
// 8b) subtítulos «resaltar palabra»: una línea por palabra, con la palabra coloreada; texto corregido → reparto
const subsK = require(path.join(root, 'lib', 'subtitles.js'));
const assK = subsK.toAss([{ start: 1, end: 3, text: 'hola a todos', words: [{ s: 1, e: 1.4, w: 'hola' }, { s: 1.5, e: 1.7, w: 'a' }, { s: 1.8, e: 2.5, w: 'todos' }] }], { mode: 'palabra', upper: true }, { width: 1080, height: 1920 });
const dl = assK.split('\n').filter((l) => l.startsWith('Dialogue'));
ok(dl.length === 3 && dl[1].includes('0:00:01.50') && /\\c&H0000D4FF&\\fscx108\\fscy108}A\{/.test(dl[1]), 'subtítulos: resaltar palabra con sus tiempos');
const wt = subsK.wordTimes({ start: 0, end: 2, text: 'uno dos tres cuatro', words: [{ s: 0, e: 1, w: 'uno' }] });
ok(wt.length === 4 && wt[0].s === 0 && wt[3].s > wt[2].s && wt[3].s < 2, 'subtítulos: texto corregido reparte los tiempos');
// 9) móvil girado: las medidas son las de la imagen ya derecha
const ffm = require(path.join(root, 'lib', 'ffmpeg.js'));
const os = require('os'); const fsx = require('fs');
const tmpRot = path.join(os.tmpdir(), 'noct-rot-test.mp4'), tmpRaw = path.join(os.tmpdir(), 'noct-raw-test.mp4');
spawnSync(process.env.CAPLIS_FFMPEG || 'ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=s=320x180:d=0.5', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', tmpRaw]);
spawnSync(process.env.CAPLIS_FFMPEG || 'ffmpeg', ['-v', 'error', '-y', '-display_rotation', '90', '-i', tmpRaw, '-c', 'copy', tmpRot]);
const rp = await ffm.probe(tmpRot);
ok(rp.width === 180 && rp.height === 320, `vídeo girado leído en vertical (${rp.width}x${rp.height})`);
try { fsx.unlinkSync(tmpRot); fsx.unlinkSync(tmpRaw); } catch {}
// 10) cambios de plano: rojo 2 s → azul 2 s → verde 2 s
const tmpSc = path.join(os.tmpdir(), 'noct-scenes-test.mp4');
spawnSync(process.env.CAPLIS_FFMPEG || 'ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=red:s=320x180:d=2:r=25', '-f', 'lavfi', '-i', 'color=blue:s=320x180:d=2:r=25', '-f', 'lavfi', '-i', 'color=green:s=320x180:d=2:r=25',
  '-filter_complex', '[0:v][1:v][2:v]concat=n=3:v=1:a=0', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', tmpSc]);
const sc = await require(path.join(root, 'lib', 'scenes.js')).scenes(tmpSc);
ok(sc.length === 2 && Math.abs(sc[0] - 2) < 0.05 && Math.abs(sc[1] - 4) < 0.05, `cambios de plano detectados (${sc.join(', ')})`);
try { fsx.unlinkSync(tmpSc); } catch {}
// 11) resumen automático: momentos fuertes en 5–7 s y 14–16 s sobre ruido suave
const tmpHi = path.join(os.tmpdir(), 'noct-highlights-test.wav');
spawnSync(process.env.CAPLIS_FFMPEG || 'ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', "aevalsrc='0.02*(random(0)-0.5)+(between(t\\,5\\,7)+between(t\\,14\\,16))*0.7*sin(2*PI*440*t)':s=48000:d=20", tmpHi]);
const hi = await require(path.join(root, 'lib', 'highlights.js')).highlights(tmpHi, 0, 0, { target: 4, seg: 2 });
ok(hi.length === 2 && [[5, 7], [14, 16]].every(([x, y], i) => hi[i][0] <= x + 0.05 && hi[i][0] >= x - 0.8 && hi[i][1] >= y && hi[i][1] <= y + 0.9), `resumen automático elige los momentos fuertes (${JSON.stringify(hi)})`);
try { fsx.unlinkSync(tmpHi); } catch {}
// 12) encuadre automático: un cuadrado que solo se mueve a la derecha → el recorte vertical se va a la derecha
const tmpAc = path.join(os.tmpdir(), 'noct-autocrop-test.mp4');
spawnSync(process.env.CAPLIS_FFMPEG || 'ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=gray:s=640x360:r=15:d=3', '-f', 'lavfi', '-i', 'color=c=red:s=60x60:r=15:d=3', '-filter_complex', "[0][1]overlay=x='520+40*sin(t*3)':y='150+100*sin(t*2)'", '-pix_fmt', 'yuv420p', tmpAc]);
const AC = require(path.join(root, 'lib', 'autocrop.js'));
const ac = await AC.autocrop(tmpAc, 0, 3, 640, 360, 1080, 1920);
ok(ac.cropX > 0.8 && ac.cropY === 0.5 && AC.bestWindow([1, 1, 1, 1, 1, 1, 1, 1], 0.3) === 0.5, `encuadre automático sigue la acción (cropX ${ac.cropX})`);
// 12b) resumen de un vídeo SIN sonido: se guía por el movimiento (el cuadrado solo se mueve entre 4 y 6 s)
const tmpMo = path.join(os.tmpdir(), 'noct-motion-test.mp4');
spawnSync(process.env.CAPLIS_FFMPEG || 'ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=gray:s=320x180:r=10:d=10', '-f', 'lavfi', '-i', 'color=c=red:s=40x40:r=10:d=10', '-filter_complex', "[0][1]overlay=x='if(between(t,4,6),140+120*sin(t*9),20)':y=70", '-pix_fmt', 'yuv420p', tmpMo]);
const hm = await require(path.join(root, 'lib', 'highlights.js')).highlights(tmpMo, 0, 10, { target: 2, seg: 2, motion: true });
ok(hm.length === 1 && hm[0][0] >= 3.4 && hm[0][1] <= 6.8, `resumen sin sonido sigue el movimiento (${JSON.stringify(hm)})`);
try { fsx.unlinkSync(tmpAc); fsx.unlinkSync(tmpMo); } catch {}
// 14) ¿voz o música?: tono seguido = música; ráfagas con pausas = voz
const tmpMu = path.join(os.tmpdir(), 'noct-kind-music.wav'), tmpVo = path.join(os.tmpdir(), 'noct-kind-voice.wav');
spawnSync(process.env.CAPLIS_FFMPEG || 'ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', "aevalsrc='0.3*sin(2*PI*220*t)+0.2*sin(2*PI*330*t)':s=44100:d=10", tmpMu]);
spawnSync(process.env.CAPLIS_FFMPEG || 'ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', "aevalsrc='0.4*sin(2*PI*180*t)*lt(mod(t\\,1.6)\\,0.9)+0.002*(random(0)-0.5)':s=44100:d=10", tmpVo]);
const HK = require(path.join(root, 'lib', 'highlights.js'));
const km = await HK.audioKind(tmpMu, 10), kv = await HK.audioKind(tmpVo, 10);
ok(km === 'music' && kv === 'voice', `voz o música por el sonido (${km}, ${kv})`);
for (const f of [tmpMu, tmpVo]) try { fsx.unlinkSync(f); } catch {}
// 13) arreglar luz: un plano oscuro y lavado se aclara y gana contraste; uno normal no se toca
const AL = require(path.join(root, 'lib', 'autolight.js'));
const dark = AL.suggest({ mean: 60, low: 10, high: 110, sat: 40 }), fine = AL.suggest({ mean: 125, low: 30, high: 215, sat: 90 });
ok(dark.brightness > 0.1 && dark.contrast > 1.2 && fine.brightness === 0 && fine.contrast === 1 && fine.saturation === 1 && !fine.what.length, `arreglar luz: corrige lo oscuro y deja lo normal (${JSON.stringify([dark.brightness, dark.contrast])})`);
// 15) subtítulos: tiempos bien redondeados (nunca «,1000») y llaves que no rompen el estilo
const srtR = subsMod.toSrt([{ start: 1.9996, end: 59.9999, text: 'a' }]);
const assR = subsMod.toAss([{ start: 0, end: 1, text: 'hola {tú}\nadiós' }], { upper: 1 }, {});
ok(/00:00:02,000 --> 00:01:00,000/.test(srtR) && /HOLA TÚ\\NADIÓS/.test(assR), 'subtítulos: tiempos redondeados, llaves fuera y saltos en MAYÚSCULAS');

console.log('\n' + (fail ? `FALLOS: ${fail}` : 'TODO OK'));
process.exit(fail ? 1 : 0);
