// Narración con TU voz clonada usando VoiceStudio (local, sin internet, sin pagar).
// Noctcut habla con el servidor local de VoiceStudio (API compatible con OpenAI en 127.0.0.1:3900).
// Si no está encendido, lo arranca él mismo SIN ventana (solo el backend Python) y lo apaga al cerrar.
//
// Motor: moss-tts-nano, SIEMPRE explícito. Medido en este PC (CPU, sin NVIDIA), 2026-11-09:
//   - "omnivoice" en la API NO es OmniVoice: es un alias del motor ACTIVO de VoiceStudio.
//   - "omnivoice-subprocess" (OmniVoice de verdad) no termina ni una frase en 300 s en CPU.
//   - moss-tts-nano: ~10 s por frase, pero la calidad varía MUCHO entre tomas (misma frase:
//     "Speech synthesizer" 0.36 en una toma y 0.76 en otra). Por eso Noctcut genera varias tomas
//     y se queda con la que mejor dice el texto.
const DEFAULT_MODEL = 'moss-tts-nano';
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');

const HOST = '127.0.0.1';
const PORT = +(process.env.OMNIVOICE_PORT || 3900);
const APPDATA = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
const LOCALAPPDATA = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
const PY = path.join(APPDATA, 'VoiceStudio', 'runtime', 'project', '.venv', 'Scripts', 'python.exe');
const BACKEND = path.join(LOCALAPPDATA, 'Programs', 'VoiceStudio', 'resources', 'backend');

let child = null;       // servidor arrancado por Noctcut (si lo arrancamos nosotros)
let starting = null;    // promesa de arranque en curso

function installed() { return fs.existsSync(PY) && fs.existsSync(path.join(BACKEND, 'main.py')); }

function request(method, p, body, { timeout = 15000 } = {}) {
  return new Promise((resolve, reject) => {
    const data = body ? Buffer.from(JSON.stringify(body), 'utf8') : null;
    const req = http.request({ host: HOST, port: PORT, path: p, method, timeout,
      headers: data ? { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': data.length } : {} }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks) }));
    });
    req.on('timeout', () => req.destroy(new Error('VoiceStudio no responde (tiempo agotado)')));
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}

async function ready() {
  try { return (await request('GET', '/v1/models', null, { timeout: 3000 })).status === 200; } catch { return false; }
}

/** Asegura que el servidor local de VoiceStudio responde; si no, lo arranca en segundo plano. */
async function ensureServer(onProgress = () => {}) {
  if (await ready()) return true;
  if (!installed()) throw new Error('VoiceStudio no está instalado (no encuentro su motor local).');
  if (!starting) {
    starting = (async () => {
      if (!child) {
        child = spawn(PY, ['main.py'], { cwd: BACKEND, windowsHide: true, stdio: 'ignore',
          env: { ...process.env, OMNIVOICE_PORT: String(PORT), PYTHONIOENCODING: 'utf-8' } });
        child.on('exit', () => { child = null; });
      }
      const t0 = Date.now();
      while (Date.now() - t0 < 240000) {
        onProgress(Math.min(0.9, (Date.now() - t0) / 90000), 'Encendiendo el motor de voz local');
        if (await ready()) return true;
        if (!child) throw new Error('El motor de VoiceStudio se cerró al arrancar.');
        await new Promise((r) => setTimeout(r, 1500));
      }
      throw new Error('VoiceStudio tardó demasiado en arrancar.');
    })().finally(() => { starting = null; });
  }
  return starting;
}

/** Perfiles de voz (tus clones). */
async function voices() {
  await ensureServer();
  const r = await request('GET', '/v1/audio/voices', null, { timeout: 20000 });
  if (r.status !== 200) throw new Error('VoiceStudio no devolvió las voces.');
  const list = JSON.parse(r.body.toString('utf8')).voices || [];
  return list.filter((v) => v.type === 'profile' && !/demo/i.test(v.name || ''))
    // tus perfiles primero
    .sort((a, b) => (/mi voz/i.test(b.name) ? 1 : 0) - (/mi voz/i.test(a.name) ? 1 : 0))
    .map((v) => ({ id: v.voice_id, name: v.name, lang: 'es' }));
}

/** Genera UNA toma de una frase. Devuelve la ruta del WAV. */
async function synth({ text, voice, model = DEFAULT_MODEL, speed = 1, seed }, outFile) {
  const body = { model, voice, input: text, response_format: 'wav', speed, language: 'es' };
  if (seed != null) body.seed = seed;
  const r = await request('POST', '/v1/audio/speech', body, { timeout: 15 * 60000 });
  if (r.status !== 200) {
    let msg = r.body.toString('utf8');
    try { msg = JSON.parse(msg).error.message; } catch {}
    throw new Error('VoiceStudio: ' + msg);
  }
  fs.writeFileSync(outFile, r.body);
  return outFile;
}

function stop() {
  if (child) { try { child.kill(); } catch {} child = null; }
}

module.exports = { installed, ensureServer, voices, synth, stop, ready, DEFAULT_MODEL };
