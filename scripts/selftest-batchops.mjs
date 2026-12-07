// Prueba de las operaciones en lote de lib/ops.js (sin ffmpeg: proyecto sintético en memoria).
import { createRequire } from 'module';
import assert from 'assert';
const require = createRequire(import.meta.url);
const { applyOps, layout } = require('../lib/ops.js');
const C = require('../lib/catalog.js');

const impact = Object.keys(C.IMPACTS)[0];
const trans = Object.keys(C.TRANSITIONS).filter((k) => k !== 'none').slice(0, 2);
const base = () => ({
  settings: { width: 1080, height: 1920, fps: 30 },
  media: { 'a.mp4': { name: 'a.mp4', kind: 'video', duration: 10 }, 'b.mp4': { name: 'b.mp4', kind: 'video', duration: 10 }, 'm.mp3': { name: 'm.mp3', kind: 'audio', duration: 4 } },
  video: [{ id: 'c1', mediaId: 'a.mp4', in: 0, out: 6, speed: 1 }, { id: 'c2', mediaId: 'b.mp4', in: 0, out: 6, speed: 1 }, { id: 'c3', mediaId: 'a.mp4', in: 6, out: 10, speed: 1 }],
  audioLanes: [[{ id: 'mu', mediaId: 'm.mp3', in: 0, out: 4, start: 0, volume: 1, fadeIn: 0, fadeOut: 1, role: 'music' }], []],
  texts: [{ id: 't1', text: 'Hola', start: 0, end: 2, x: 540, y: 400, size: 80, color: 'ffffff', anim: 'none', role: 'titular' }],
  fx: [],
});
const run = async (ops) => (await applyOps(base(), ops)).project;

let p = await run([{ op: 'duplicate_clip', id: 'c1', times: 2, speed: 2 }]);
assert.equal(p.video.length, 5); assert.equal(p.video[1].speed, 2); assert.notEqual(p.video[1].id, 'c1');

p = await run([{ op: 'duplicate_text', id: 't1', starts: [3, 6], text: 'Otra' }]);
assert.equal(p.texts.length, 3); assert.equal(p.texts[2].start, 6); assert.equal(p.texts[2].end, 8); assert.equal(p.texts[1].text, 'Otra');

p = await run([{ op: 'duplicate_audio', id: 'mu', starts: [5, 10] }]);
assert.equal(p.audioLanes.flat().length, 3);

p = await run([{ op: 'loop_audio', id: 'mu', xfade: 0.2 }]);
const mus = p.audioLanes.flat().sort((a, b) => a.start - b.start);
assert.equal(mus.length, 4); // 16 s de vídeo / 4 s
assert.equal(mus[3].start + (mus[3].out - mus[3].in), 16); assert.equal(mus[3].fadeOut, 1); assert.equal(mus[0].fadeOut, 0.2);

p = await run([{ op: 'add_texts', defaults: { size: 50, dur: 1 }, items: ['uno', { text: 'dos', start: 2 }] }]);
assert.equal(p.texts.length, 3); assert.equal(p.texts[2].size, 50); assert.equal(p.texts[2].start, 2);

p = await run([{ op: 'style_texts', where: { role: 'titular' }, set: { color: '#ff0000', glow: null }, scale: 1.5, dy: 10 }]);
assert.equal(p.texts[0].color, 'ff0000'); assert.equal(p.texts[0].size, 120); assert.equal(p.texts[0].y, 410);
p = await run([{ op: 'style_texts', where: { match: 'nada' }, set: { color: '000000' } }]);
assert.equal(p.texts[0].color, 'ffffff');

p = await run([{ op: 'add_fx_series', type: impact, cuts: true }]);
assert.deepEqual(p.fx.map((f) => f.start), [6, 12]);
p = await run([{ op: 'add_fx_series', type: impact, every: 4, from: 2 }]);
assert.deepEqual(p.fx.map((f) => f.start), [2, 6, 10, 14]);

p = await run([{ op: 'set_transitions', types: trans, dur: 0.4 }]);
assert.equal(p.video[0].transition, undefined); assert.equal(p.video[1].transition.type, trans[0]); assert.equal(p.video[2].transition.type, trans[1]);

p = await run([{ op: 'speed_ramp', id: 'c2', from: 1, to: 3, steps: 4, ease: 'in' }]);
assert.equal(p.video.length, 6); assert.equal(p.video[1].id, 'c2'); assert.equal(p.video[1].speed, 1); assert.equal(p.video[4].speed, 3);
assert.equal(p.video[1].in, 0); assert.equal(p.video[4].out, 6);
p = await run([{ op: 'speed_ramp', id: 'c2', in: 2, out: 4, to: 0.5, steps: 2 }]);
assert.equal(p.video.length, 6); assert.deepEqual(p.video.slice(1, 5).map((c) => [c.in, c.out, c.speed]), [[0, 2, 1], [2, 3, 1], [3, 4, 0.5], [4, 6, 1]]);

p = await run([{ op: 'trim_to', dur: 8 }]);
assert.equal(layout(p).end, 8); assert.equal(p.video.length, 2);

p = await run([{ op: 'reorder_clips', order: ['c3', 'c1'] }]);
assert.deepEqual(p.video.map((c) => c.id), ['c3', 'c1', 'c2']);
p = await run([{ op: 'reorder_clips', reverse: true }]);
assert.deepEqual(p.video.map((c) => c.id), ['c3', 'c2', 'c1']);

await assert.rejects(run([{ op: 'add_fx_series', type: impact }]), /starts/);
console.log('OK · operaciones en lote');

p = await run([{ op: 'retime_cuts', cuts: [2.5, 5, 12] }]);
assert.deepEqual(layout(p).items.map((x) => Math.round(x.end * 100) / 100), [2.5, 5, 12]);
assert.equal(p.video[0].out, 2.5); assert.ok(Math.abs(p.video[2].speed - 4 / 7) < 1e-5); // c3 no tiene 7 s de material: se ralentiza

p = await run([{ op: 'clear', what: 'texts' }, { op: 'text_sequence', text: 'esto es una prueba', start: 1, end: 3, even: true, size: 90 }]);
assert.deepEqual(p.texts.map((t) => [t.text, t.start, t.end]), [['esto', 1, 1.5], ['es', 1.5, 2], ['una', 2, 2.5], ['prueba', 2.5, 3]]); assert.equal(p.texts[0].size, 90);
p = await run([{ op: 'clear', what: 'texts' }, { op: 'text_sequence', text: 'uno|dos tres', clip: 'c2', accumulate: true, even: true }]);
assert.deepEqual(p.texts.map((t) => [t.text, t.start, t.end, t.clip]), [['uno', 6, 9, 'c2'], ['uno dos tres', 9, 12, 'c2']]);
console.log('OK · retime_cuts y text_sequence');

p = await run([{ op: 'style_audio', where: { role: 'music' }, set: { fadeIn: 0.5, afx: null }, gain: 0.5 }]);
assert.equal(p.audioLanes[0][0].volume, 0.5); assert.equal(p.audioLanes[0][0].fadeIn, 0.5);
p = await run([{ op: 'fit_to_audio', role: 'music', tail: 0.5 }]);
assert.equal(layout(p).end, 4.5);
p = await run([{ op: 'update_audio', id: 'mu', start: 14 }, { op: 'fit_to_audio', id: 'mu' }]);
assert.ok(Math.abs(layout(p).end - 18) < 0.01);
console.log('OK · style_audio y fit_to_audio');
