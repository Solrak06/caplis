# Noctcut

**Editor de vídeo gratis para Windows, en español.** Suelta tus vídeos y en un minuto tienes un montaje listo para
YouTube, TikTok, Reels o Instagram: corta, pon música, textos, subtítulos automáticos, voz y efectos, y descárgalo en MP4.

Funciona sin conexión y sin cuentas. La IA (subtítulos, mejorar voz) trabaja en tu propio PC.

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
| Voces automáticas | leer en voz alta un texto | edge-tts (pip) |

## Cómo se usa

1. **Suelta tus vídeos y fotos** en la pantalla de inicio: se crea el proyecto con el formato adecuado y se colocan en
   orden. También puedes empezar vacío eligiendo YouTube, Shorts/TikTok/Reels, Instagram, Cuadrado o Carrusel.
2. **Corta**: pon el cursor y pulsa **S** (o clic derecho → «Dividir aquí»). Arrastra los bordes de un clip para
   recortarlo; arrastra el clip para cambiarlo de sitio.
3. **Añade** desde las pestañas de la izquierda: Sonidos (música y efectos), Texto, Subtítulos, Narrar (graba tu voz o
   usa una voz automática), Efectos y Sin ruido (limpia el ruido de la voz).
4. **Descargar MP4**: elige formato y calidad. Los vídeos van a `Vídeos\Noctcut`.

Pulsa **F1** dentro del programa para ver la guía y todos los atajos.

### Lo más útil

- **Clic derecho en un clip**: dividir, duplicar (Ctrl+D), velocidad 0,5×–3×, separar el audio, **quitar silencios**
  (corta solo las pausas), congelar imagen, mejorar voz.
- **Subtítulos automáticos** de todo el montaje, sincronizados aunque hayas recortado; se corrigen en una lista y
  salen grabados en el MP4. Estilo **«Resaltar palabra»** (la palabra que se dice se ilumina, como en Reels/TikTok)
  y líneas cortas automáticas en vertical. También se guardan como `.srt`.
- **Imagen o vídeo encima**: logo, marca de agua o pegatina (un PNG se coloca solo en la esquina todo el vídeo), o tu cámara/una reacción en pequeño, con su sonido en una pista aparte.
- **Resumen automático**: de un vídeo largo, un clic se queda con lo mejor (los 30 s con más risas, gritos o acción).
- **Subtítulos traducidos**: en Idioma elige «Traducir al inglés» y los subtítulos salen en inglés aunque hables en español (o en cualquier idioma).
- **Centrar en la acción**: al pasar un vídeo horizontal a vertical con «Llenar», la IA mira dónde hay movimiento en cada clip y coloca ahí el recorte.
- **Arreglar luz y color**: un clic (en Efectos o con clic derecho en el clip) mide el clip y lo corrige si está oscuro, quemado o apagado; también para todos los clips a la vez.
- **Voz o música, sola**: al soltar un audio, Noctcut escucha si es una voz (hace pausas) o música (suena seguida) y lo coloca en su pista; la música baja sola cuando hablas.
- **Cámara lenta aquí**: clic derecho en un clip → el segundo que empieza en el cursor va a mitad de velocidad (lo de detrás se mueve solo).
- **Quitar muletillas**: en Subtítulos, un botón escucha el montaje y corta los «eh», «em», «mmm» sin dejar huecos.
- **Edición por texto**: en la lista de subtítulos, ✂ quita esa frase del vídeo. Al borrar, recortar o quitar silencios, subtítulos, voces y textos se mueven con el vídeo.
- **Emojis en color** en los textos (fila de emojis en el editor), igual en la vista previa que en el MP4.
- **Dividir por escenas**, **zoom** fijo por clip, **copiar y pegar** clips (también entre proyectos).
- **Encuadre «Desenfoque»**: un vídeo horizontal en un Reel se ve entero con su propio fondo difuminado.
- **Cortes al ritmo** de la música, **repetir música** hasta el final y bajarla sola cuando hablas.
- **Girar** clips grabados de lado; los vídeos del móvil (HEVC, girados) y ProRes se abren sin más.
- **Grabar voz** con el micrófono mientras ves el vídeo (Narrar → Grabar).
- **27 sonidos y músicas propios** incluidos (whooshes, golpes, risas, bases), más tus propias carpetas. Enlaces a música
  gratis (Biblioteca de audio de YouTube, Pixabay, Freesound).
- **16 looks de color** que se prueban pasando el ratón, 44 transiciones, impactos (flash, zoom, sacudida…), plantillas
  de texto animadas.
- **Volumen final «Redes»**: iguala el volumen al que usan YouTube, TikTok e Instagram.
- **Versiones**: «Guardar versión» deja un punto al que volver; todo se guarda solo mientras editas.
- **Guardar fotograma** (PNG) para miniaturas, y **carruseles de fotos** para Instagram/TikTok.

## Dónde se guarda todo

- Proyectos: `Documentos\Noctcut\Proyectos` (archivos `.caplis`).
- Vídeos descargados: `Vídeos\Noctcut`. Grabaciones de voz y fotogramas, en subcarpetas de ahí.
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
