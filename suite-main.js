// Suite en el proceso principal de Electron (los 3 programas).
// ORIGINAL en Desktop\Iconos\Suite\suite-main.js — aplicar.py lo copia a cada programa: no edites las copias.
//  · Cada programa con su propio botón en la barra de tareas (AppUserModelID propio, aunque compartan Electron).
//  · Una sola ventana por programa: si ya está abierto, se trae al frente.
//  · Saltar a otro programa (barra de arriba): si está abierto, se va a SU ventana y se le pasa el canal; si no, se abre.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');

const DATOS = require('./suite-datos.json');  // programas y canales (lo escribe aplicar.py desde suite.json)
const ESTADO = path.join(process.env.LOCALAPPDATA || os.tmpdir(), 'Suite-Canales', 'canal.json');
const ENFOCAR = DATOS.enfocar;
// Canales archivados (clic derecho en la barra): comunes a los 3 programas.
const ARCHIVADOS = path.join(path.dirname(ESTADO), 'archivados.json');
const leerArchivados = () => { try { const a = JSON.parse(fs.readFileSync(ARCHIVADOS, 'utf8')); return Array.isArray(a) ? a : []; } catch { return []; } };  // Iconos\Suite\suite-enfocar.exe

// El canal que otro programa le ha pedido a «app» (válido 90 s); si no hay, null → el programa abre el primero.
function canalPedido(app) {
  try {
    const e = JSON.parse(fs.readFileSync(ESTADO, 'utf8'));
    if (e.para === app && Date.now() - e.t < 90000) return e.canal || null;
  } catch {}
  return null;
}

function instalar({ app: id, electron, ventana, unico = true }) {
  const { app, ipcMain, shell } = electron;
  const yo = DATOS.apps.find((a) => a.id === id) || { nombre: id };
  app.setAppUserModelId(`Suite.${yo.nombre}`);
  if (unico && !app.requestSingleInstanceLock()) { app.quit(); return false; }
  const avisar = () => {
    const w = ventana(), c = canalPedido(id);
    if (c && w && !w.isDestroyed()) w.webContents.send('suite:canal', c);
  };
  app.on('second-instance', () => {
    const w = ventana();
    if (!w || w.isDestroyed()) return;
    if (w.isMinimized()) w.restore();
    w.show(); w.focus(); avisar();
  });
  // si otro programa nos trae al frente, el canal llega por el archivo de estado
  try {
    fs.mkdirSync(path.dirname(ESTADO), { recursive: true });
    let ultimo = 0;
    fs.watch(path.dirname(ESTADO), (_ev, archivo) => {
      if (String(archivo || '').startsWith('archivados')) {  // otro programa archivó/recuperó un canal
        const w = ventana(); if (w && !w.isDestroyed()) w.webContents.send('suite:archivados', leerArchivados());
        return;
      }
      if (Date.now() - ultimo > 300) { ultimo = Date.now(); setTimeout(avisar, 120); }
    });
  } catch {}
  ipcMain.handle('suite:abrir', (_e, otra, canal) => new Promise((resolve) => {
    const a = DATOS.apps.find((x) => x.id === otra);
    if (!a) return resolve('programa desconocido');
    fs.mkdirSync(path.dirname(ESTADO), { recursive: true });
    fs.writeFileSync(ESTADO, JSON.stringify({ para: otra, canal: canal || null, t: Date.now() }));
    const abrir = () => shell.openPath(a.exe).then(resolve);
    if (!ENFOCAR || !fs.existsSync(ENFOCAR)) return abrir();
    execFile(ENFOCAR, [a.nombre], { windowsHide: true }, (err) => (err ? abrir() : resolve('')));
  }));
  ipcMain.handle('suite:canalInicial', () => canalPedido(id));
  ipcMain.handle('suite:archivados', () => leerArchivados());
  ipcMain.handle('suite:archivar', (_e, canal, archivar) => {
    const a = new Set(leerArchivados());
    if (archivar) a.add(canal); else a.delete(canal);
    fs.mkdirSync(path.dirname(ARCHIVADOS), { recursive: true });
    fs.writeFileSync(ARCHIVADOS, JSON.stringify([...a]));
    return [...a];
  });
  return true;
}

module.exports = { instalar, canalPedido, ESTADO, ARCHIVADOS, leerArchivados };
