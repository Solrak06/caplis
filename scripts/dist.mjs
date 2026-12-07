// Empaqueta Noctcut para Windows como carpeta portátil + ZIP (dist/), listo para subir a GitHub Releases.
//   npm run dist
// No incluye datos personales: proyectos, canales, generados, recursos, audio propio, puente con Claude ni la suite.
import { packager } from '@electron/packager';
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const OUT = path.join(ROOT, 'dist');

// Solo entra lo que hace falta para ejecutar la app
const KEEP = [/^\/main\.js$/, /^\/preload\.js$/, /^\/package\.json$/, /^\/LICENSE$/, /^\/README\.md$/, /^\/lib(\/|$)/, /^\/renderer(\/|$)/,
  /^\/engines(\/|$)/, /^\/sonidos(\/|$)/];
const DROP = [/\.bak-/, /\/suite-main\.js$/, /\/suite-datos\.json$/, /\.exe$/, /\/engines\/.*\.(rnnn|bin)$/];

const ignore = (p) => {
  if (!p || p === '/') return false;
  p = p.replace(/\\/g, '/');
  if (DROP.some((r) => r.test(p))) return true;
  // las carpetas intermedias tienen que poder recorrerse
  return !KEEP.some((r) => r.test(p));
};

fs.rmSync(OUT, { recursive: true, force: true });
const [dir] = await packager({
  dir: ROOT, out: OUT, overwrite: true, platform: 'win32', arch: 'x64',
  name: 'Noctcut', executableName: 'Noctcut', appVersion: pkg.version,
  icon: path.join(ROOT, 'build', 'caplis.ico'),
  asar: false, // ffmpeg lee los sonidos incluidos: no pueden ir dentro de un .asar
  prune: true, ignore,
  win32metadata: { CompanyName: 'Noctcut', FileDescription: 'Noctcut - editor de vídeo', ProductName: 'Noctcut', InternalName: 'Noctcut' },
});
// La carpeta «proyectos» de un empaquetado nunca existe: así va a Documentos\Noctcut\Proyectos.
fs.writeFileSync(path.join(dir, 'LEEME.txt'), [
  'Noctcut ' + pkg.version + ' - editor de vídeo gratis',
  '',
  '1. Abre Noctcut.exe (Windows puede avisar porque el programa no está firmado: «Más información» → «Ejecutar de todas formas»).',
  '2. La primera vez, en «Tu equipo» pulsa «Instalar» en «Motor de vídeo (ffmpeg)» si sale en rojo.',
  '3. Suelta tus vídeos en la pantalla de inicio y a editar. F1 = ayuda.',
  '',
  'Tus proyectos se guardan en Documentos\\Noctcut\\Proyectos y los vídeos en Vídeos\\Noctcut.',
].join('\r\n'), 'utf8');

const zip = path.join(OUT, `Noctcut-${pkg.version}-windows.zip`);
execFileSync('powershell.exe', ['-NoProfile', '-Command', `Compress-Archive -Path '${dir}\\*' -DestinationPath '${zip}' -Force`], { stdio: 'inherit' });
const mb = (fs.statSync(zip).size / 1048576).toFixed(0);
console.log(`Listo: ${dir}\n      ${zip} (${mb} MB)`);
