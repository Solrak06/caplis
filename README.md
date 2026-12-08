# Noctcut

**Editor de vídeo gratis para Windows, en español.** Suelta tus vídeos y en un minuto tienes un montaje listo para
YouTube, TikTok, Reels o Instagram: corta, pon música, textos, subtítulos automáticos, voz y efectos, y descárgalo en MP4.

Funciona sin conexión y sin cuentas. La IA (subtítulos, resumen automático, arreglar luz, quitar ruido…) trabaja en tu propio PC; solo las voces neuronales de «Narrar» usan internet (las voces de Windows no).

## Instalar

1. Descarga `Noctcut-x.y.z-windows.zip` desde **Releases** y descomprímelo donde quieras.
2. Abre **Noctcut.exe**. Windows puede avisar porque el programa no está firmado: pulsa «Más información» y
   «Ejecutar de todas formas».
3. La primera vez mira el recuadro **Tu equipo** en la pantalla de inicio. Si «Motor de vídeo (ffmpeg)» sale en rojo,
   pulsa **Instalar** (usa `winget`, que ya viene con Windows 10 y 11) y reinicia Noctcut.

Opcional, también desde **Tu equipo**, con un clic cada uno:

| Extra | Para qué | Qué instala |
|---|---|---|
| Python | lo necesitan los dos siguientes | Python 3.12 (winget) |
| Subtítulos automáticos | escribir lo que se dice en el vídeo | faster-whisper (pip) |
| Voces neuronales | leer un texto con voz natural (necesita internet) | edge-tts (pip) |

## Cómo se usa

1. **Suelta tus vídeos y fotos** en la pantalla de inicio: se crea el proyecto con el formato adecuado y se colocan en
   orden de nombre (IMG_2 antes que IMG_10). También puedes empezar vacío eligiendo YouTube, Shorts/TikTok/Reels, Instagram, Cuadrado o Carrusel.
2. **Corta**: pon el cursor y pulsa **S** (o clic derecho → «Dividir aquí»). Arrastra los bordes de un clip para
   recortarlo; arrastra el clip para cambiarlo de sitio (o clic derecho → «Mover antes / Mover después»).
   Junto al contador ves también el tiempo dentro del clip que hay bajo el cursor.
3. **Añade** desde las pestañas de la izquierda: Sonidos (música y efectos), Texto, Subtítulos, Narrar (graba tu voz o
   usa una voz automática), Efectos y Sin ruido (limpia el ruido de la voz).
4. **Descargar MP4**: elige formato y calidad, y dónde guardarlo (te propone tu carpeta `Vídeos`).

Pulsa **F1** dentro del programa para ver la guía y todos los atajos.

### IA que trabaja por ti (todo en tu PC, sin cuentas)

- **Subtítulos automáticos** de todo el montaje, sincronizados aunque hayas recortado; se corrigen en una lista (que señala las palabras dudosas) y
  salen grabados en el MP4. Estilo **«Resaltar palabra»** (la palabra que se dice se ilumina, como en Reels/TikTok),
  líneas cortas en vertical y emojis en color. También se guardan como `.srt`. Pueden salir **traducidos al inglés**
  aunque hables en español (o en cualquier idioma).
- **Resumen automático**: de un vídeo largo, un clic se queda con lo mejor (unos 30 s con más risas, gritos o acción; si el vídeo no tiene sonido, los de más movimiento).
- **Quitar silencios** (corta solo las pausas) y **quitar muletillas** («eh», «em», «mmm») sin dejar huecos.
- **Arreglar luz y color**: mide el clip y lo corrige si está oscuro, quemado o apagado.
- **Centrar en la acción**: al pasar un vídeo horizontal a vertical, mira dónde hay movimiento y coloca ahí el recorte.
- **Voz o música, sola**: al soltar un audio, escucha si es una voz o música y lo pone en su pista; la música baja
  sola cuando hablas.
- **Sin ruido**: limpia una voz grabada con viento, tráfico o eco. **Narrar** convierte texto en voz.
- **Cortar en cada cambio de escena** (un clip por cada cambio de plano) y **cortes al ritmo** de la música.

### Editar

- **Clic derecho en un clip**: dividir, mover antes o después, duplicar (Ctrl+D), copiar y pegar (también entre proyectos), velocidad
  0,5×–3×, **transición** con el clip anterior (o pulsa el ⇄ de la unión entre dos clips), **cámara lenta aquí**, congelar imagen, separar el audio, guardar la imagen para la miniatura.
- **Edición por texto**: en la lista de subtítulos, ✂ quita esa frase del vídeo. Al borrar, recortar o cambiar la
  velocidad, subtítulos, voces y textos se mueven con el vídeo.
- **Imagen o vídeo encima**: tu logo (un PNG va solo a una esquina libre), una pegatina, o tu cámara/una reacción en
  pequeño con su sonido; pantalla verde incluida.
- **Textos animados** con plantillas y fila de emojis (y **pantalla final**: con el cursor al final, el texto va después del vídeo sobre la última imagen quieta); **25 looks de color** que se prueban pasando el ratón,
  42 transiciones, impactos (flash, zoom, sacudida…) y **zoom** fijo por clip.
- **Grabar voz** con el micrófono mientras ves el vídeo, o que una **voz automática** lea tu texto (Narrar); te dice
  cuánto durará y, si se pasa, alarga el vídeo; se puede cancelar, y al terminar ofrece bajar el sonido del vídeo para que
  la voz se oiga.
- **Fotos**: duración de cada una (o todas iguales), con movimiento suave, y **cambio de foto al ritmo** de la música.
- **27 sonidos y músicas propios** incluidos (whooshes, golpes, risas, bases), más tus carpetas, y enlaces a música
  gratis y legal (Biblioteca de audio de YouTube, Pixabay, Freesound). **Repetir música** hasta el final con un clic.

### Para redes

- **Formatos** YouTube, Reels/TikTok/Shorts, cuadrado e Instagram 4:5; al soltar archivos elige el de la mayoría.
- **Encuadre «Desenfoque»**: un vídeo que no encaja se ve entero con su propio fondo difuminado (o «Llenar» recortando).
- **Volumen final «Redes»**: iguala el volumen al que usan YouTube, TikTok e Instagram.
- **Carruseles de fotos** para Instagram/TikTok y textos de publicación (título, descripción, hashtags), con
  **hashtags sugeridos** a partir de lo que se dice en el vídeo. «Preparar carpeta para subir» junta el MP4, la portada y
  el texto para copiar y pegar (Noctcut no sube nada por ti). «Revisar el montaje» da consejos para redes.
- **Girar** clips grabados de lado; los vídeos del móvil (HEVC, girados) y ProRes se abren sin más.
- **Versiones**: todo se guarda solo mientras editas; «Guardar versión» deja un punto al que volver.

## Dónde se guarda todo

- Proyectos: `Documentos\Noctcut\Proyectos` (archivos `.caplis`).
- Vídeos descargados: donde elijas al guardar (te propone tu carpeta `Vídeos`). Grabaciones de voz y fotogramas, en
  subcarpetas de `Vídeos\Noctcut`.
- Ajustes: carpeta de datos de la app (`%APPDATA%\Noctcut`).

## Para desarrolladores

```
npm install
npm start        # abrir desde el código
npm run check    # pruebas automáticas (necesitan ffmpeg)
npm run dist     # empaqueta dist\Noctcut-<versión>-windows.zip
```

Electron + ffmpeg. La vista previa se dibuja en vivo (sin renderizar) y lo que se ve es lo que sale en el MP4.
Variables útiles: `NOCTCUT_SOLO=1` (modo independiente), `NOCTCUT_PROJECTS=<carpeta>`, `CAPLIS_FFMPEG`/`CAPLIS_FFPROBE`,
`CAPLIS_PYTHON`. El uso avanzado (conector para Claude Code, suite Noctguion/Noctplan, estilos de canal) está en
[docs/AVANZADO.md](docs/AVANZADO.md) y [CONECTOR.md](CONECTOR.md).

## Licencia

MIT. Los sonidos de `sonidos/` están generados por código para este proyecto y son de uso libre.
