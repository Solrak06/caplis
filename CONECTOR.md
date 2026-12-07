# Conector Noctcut ↔ Claude Code / Noctguion

Claude **monta y retoca** proyectos de Noctcut **sin renderizar**. Noctcut (abierto) recarga el proyecto en vivo; tú lo
previsualizas, pides otro cambio, Claude lo aplica… y solo cuando te guste exportas el MP4. Cada cambio queda como una
**versión** del mismo proyecto: en Noctcut, pestaña **Versiones**, puedes ver cualquiera y restaurarla.

## Flujo de trabajo (iterar sin render)
1. `build receta.json --load` → crea el proyecto (o lo actualiza si ya existe: misma ruta = mismo proyecto, versión nueva).
2. `get <proyecto>` → ids, tiempos y efectos actuales.
3. `edit <proyecto> ops.json --msg "qué cambia"` → aplica cambios, guarda versión, Noctcut recarga al instante.
4. Para comprobar sin render: `lint <proyecto>` (reglas), `frame <proyecto> <t> f.jpg` (1 fotograma, ~4 s) o
   `sheet <proyecto> hoja.jpg --every 0.5`.
5. `history` / `revert <proyecto> <n>` si hay que volver atrás.
6. Final: `render <proyecto> salida.mp4` (o el botón Exportar de Noctcut).

## Comandos — `node caplis-connect.mjs <comando>`
| Comando | Qué hace |
|---|---|
| `status` | ¿Noctcut abierto?, motores, estado (proyecto, `playT`, vista…) |
| `catalog` | Repertorio completo: looks, ajustes, movimientos, impactos, transiciones, efectos de audio, plantillas y animaciones de texto, fuentes |
| `build <receta> [--into <proyecto>] [--msg ..] [--load] [--play] [--render out.mp4]` | Monta desde receta. `--into` = reescribe ESE proyecto como versión nueva |
| `get <proyecto> [--full]` | Resumen editable (o JSON completo) + últimas versiones |
| `edit <proyecto> <ops.json \| '[...]' \| -> --msg ".." [--dry] [--no-load] [--seek t] [--author claude]` | Aplica operaciones (abajo) |
| `lint <proyecto> [--canal nefralis\|solrak\|mrowl]` | Reglas de Noctguion sin renderizar: legibilidad (0,6 s + 0,32 s/palabra), zona segura, ≤ 2 tipografías, plano ≤ 3,5 s, gancho (texto, movimiento y golpe en el 0), música y huecos de audio, transiciones/impactos que no van con el canal. Sale con código 2 si hay errores |
| `history <proyecto>` / `revert <proyecto> <n>` | Versiones / restaurar (crea versión nueva) |
| `frame <proyecto> <t> <out.jpg> [--width 540]` | Un fotograma con todos los efectos y textos |
| `sheet <proyecto> <out.jpg> [--every 1] [--cols 6] [--width 240]` | Hoja de contacto con marca de tiempo |
| `render <proyecto> <out.mp4> [--quality alta\|normal\|rapida] [--draft] [--range a-b]` | MP4 (`--draft` = mitad de resolución y rápido) |
| `sfx "<búsqueda>" [--limit 10]` | Busca efectos de sonido (acepta español: golpe, silbido, subida, campana, grave, glitch…) |
| `load <proyecto> [--play] [--seek t] [--version n]` | Abre en la app (con `--version`, vista previa de una versión) |
| `toast "msg"`, `control [--seek t] [--play] [--pause] [--tab ...] [--select slide:3]`, `say`, `voices`, `enhance` | Varios |
| `carousel <proyecto> [carpeta] [--format jpg\|png] [--only 1,3] [--no-sheet]` | Exporta cada diapositiva como imagen a tamaño real (`01.jpg`…) + `_hoja.jpg` para revisarlas de un vistazo. Por defecto en `<carpeta de Noctguion>/carrusel` |
| `package <proyecto> [--out carpeta] [--video\|--no-video] [--quality alta]` | **Paquete de subida**: `video.mp4` (o `carrusel/*.jpg` + `carrusel.mp4` con `--video`), `portada.jpg`, `descripcion.txt` (lista para pegar), `titulo.txt`, `publicacion.json`, `paquete.json`. Por defecto en `<carpeta de Noctguion>/publicar` |
| `styles` | Estilo base de cada canal (Nefralis, Solrak, Mr Owl), maquetas de diapositiva y plataformas |

`<proyecto>` = ruta a `.caplis` o su nombre (se busca en `proyectos/`). `get`, `lint`, `frame`, `sheet` y `render`
aceptan `--version n` para trabajar sobre una versión del historial sin tocar el proyecto (también `carousel` y `package`).

## Operaciones de `edit` (JSON: lista de `{ "op": ..., ... }`)
Clips de vídeo: `id` = id del clip **o posición** (0 = primero). Audio, textos y efectos: `id` (lo da `get`).
| op | campos |
|---|---|
| `set_project` | `name, aspect, fit (contain\|cover), fps, script` |
| `set_meta` | `viralis: {canal, titulo, …}` — metadatos de origen (se fusionan; `null` borra) |
| `add_clip` | `file, index?, in, out, speed, volume, muted, fx, transition, cropX, note` |
| `update_clip` | `id, in, out, speed, volume, muted, cropX, fx (se fusiona; null borra), transition` |
| `remove_clip` / `move_clip` | `id` / `id, index` |
| `split_clip` | `t` (segundo del montaje) `[, id]` |
| `replace_media` | `id, file [, in, out]` — cambia el plano por otro archivo manteniendo su duración |
| `set_transition` | `id, type, dur` (`type` de `catalog.transitions`, «none» = corte) |
| `set_fx` | `id` \| `ids:[..]` \| `all:true`, `fx:{...}` |
| `add_audio` | `file, start, in, out, volume, fadeIn, fadeOut, role (voice\|music\|sfx\|ambience), ducking, afx, lane, name` |
| `add_sfx` | `start, query \| file, volume, pick, afx` — elige de la biblioteca |
| `update_audio` / `remove_audio` | `id, ...campos de add_audio, file?` / `id` |
| `set_role_volume` | `role, volume` o `factor` (p. ej. toda la música ×0.7) |
| `add_text` | `template, text, start, end \| dur, x, y (0–1), size (px a 1080 de alto), color, outline, box, glow, font, anim, italic, bold, wrap (caracteres por línea), align (left\|center\|right), role (titular\|apoyo\|clave\|firma)` · con `slide` (o `clip`) = id o posición del plano, el texto queda **pegado** a él: `start`/`end` relativos al plano (sin `end` ni `dur`, dura hasta el final del plano) y se mueve/borra con él |
| `update_text` / `remove_text` | `id, ...` / `id` |
| `add_fx` / `update_fx` / `remove_fx` | `type, start, dur, intensity` (impactos) / `id, ...` / `id` |
| `set_captions` | `items:[{start,end,text}], style, burn` |
| `shift` | `from, by` — mueve audio, textos y efectos posteriores |
| `clear` | `what: texts \| fx \| captions \| audio \| sfx \| clip_fx` |
| `set_publish` | `titulo, alternativas[], descripcion, hashtags[], portada_s, texto_portada, sonido_en_app, cuando_publicar, hora, comentario_fijado, para_ninos` · o `file` = el `publicacion.json` de Noctguion (se fusiona; `null` borra un campo; `publicacion: null` borra todo). Hashtags se normalizan (#, sin duplicados) |
| `apply_style` | `canal: nefralis \| solrak \| mrowl` (Solrak con `linea: "roblox"` o `canal: "solrak-roblox"` = estilo colorido de los vídeos de Roblox; AXOLOCO está archivado) — look del canal en todos los planos (menos la contraportada) y tipografía/colores/animación de cada texto según su `role` (si no lo tiene, se deduce: ≥ 56 → titular). En carrusel también fondos y maquetas. `look: false` / `anim: false` para no tocarlos |
| **En lote** (mucho montaje con pocas operaciones) | |
| `duplicate_clip` | `id, times, index` + cualquier campo de clip / `fx` / `transition` para las copias |
| `duplicate_text` | `id, start \| offset \| starts:[…], dur` + campos de texto que cambian en la copia |
| `duplicate_audio` | `id, start \| offset \| starts:[…], lane` + campos de audio (sin `start`: justo detrás del original) |
| `loop_audio` | `id, until (def. fin del vídeo), gap, xfade (fundido entre repeticiones)` — repite música/ambiente hasta cubrir el vídeo; la última copia se recorta y conserva el `fadeOut` original |
| `add_texts` | `items:[texto \| {…add_text}], defaults:{…}` |
| `style_texts` | `where:{role, anim, font, clip, ids, from, to, match (regex)}` (sin `where` = todos) · `set:{…campos de texto, null borra}` · `scale` (tamaño ×), `dx`, `dy` |
| `add_fx_series` | `type, dur, intensity` + instantes: `starts:[…]` \| `cuts: true` (cada corte) \| `every` (s) con `from`, `to` |
| `add_sfx_series` | como `add_sfx` + los mismos instantes; `queries:[…]` alterna sonidos, `offset` adelanta/retrasa (p. ej. −0.15 para un whoosh antes del corte) |
| `set_transitions` | `type \| types:[…] (se alternan), dur, ids` — sin `ids`, todos los cortes |
| `speed_ramp` | `id, from, to, steps (2–24, def. 6), ease (linear\|in\|out\|inout), in, out (tramo de la fuente)` — trocea el clip en tramos de velocidad progresiva |
| `trim_to` | `dur` — recorta el montaje por el final (y audio, textos y efectos; `all: false` = solo vídeo) |
| `retime_cuts` | `cuts:[s…]` (`cuts[i]` = final del clip i), `first` (clip por el que empezar), `mode: 'speed'` — lleva los cortes a instantes exactos (golpes de la música): recorta si hay material; si no, cambia la velocidad; las imágenes se alargan |
| `text_sequence` | `text, start, end \| dur, mode (word \| line \| chunk con «\|»), even (mismo tiempo por parte; def. proporcional a la longitud), accumulate (la frase se va construyendo), hold (s extra en la última)` + campos de `add_text` (incl. `clip`/`slide`: reparte sobre ese plano) |
| `style_audio` | `where:{role, lane, ids, from, to}` (sin `where` = todos) · `set:{volume, fadeIn, fadeOut, afx, muted, ducking, role…, null borra}` · `gain` (volumen ×) |
| `fit_to_audio` | `id` \| `role` (def. voice), `tail` (s de cola) — el montaje acaba donde acaba ese audio: recorta el vídeo o alarga/ralentiza el último clip |
| `reorder_clips` | `order:[ids o posiciones]` (el resto queda detrás) \| `reverse: true` |
| **Carrusel** | |
| `set_carousel` | `platform (instagram\|tiktok\|tiktok34\|cuadrado), canal, slideDur (s en el vídeo), handle ("@cuenta" en cada diapositiva; con canal, por defecto @Nefralis / @Solrak / @MrOwl; `null` la quita), counter (1/N, def. true), swipe («Desliza →» en la 1.ª, def. true), swipeText, transition (entre diapositivas en el vídeo), motion (Ken Burns solo en el vídeo), scrim (oscurecer foto bajo texto, def. true), style {accent, muted, bg…}` · `off: true` = deja de ser carrusel |
| `add_slide` | `layout, …campos de la maqueta, file (imagen) \| bg ("112233" \| {gradient:["111111","333333"], angle: vertical\|horizontal\|diagonal}), texts:[{text, x, y, size, …}], index, dur, fx, note` |
| `update_slide` | `id \| slide (posición), …campos de la maqueta (null borra), layout, file \| bg, dur, fx, note, texts` — rehace la maqueta; `texts` sustituye los textos propios |
| `remove_slide` / `move_slide` | `id` / `id, index` (sus textos van con ella) |

## Carruseles de imágenes (Instagram / TikTok fotos)
Un carrusel es un proyecto normal en el que **cada clip de la pista de vídeo es una diapositiva** (imagen o fondo
generado) y sus textos van pegados a ella. Lo ves en Noctcut (pausado = como la imagen final; Re Pág / Av Pág cambia de
diapositiva), lo exportas con `carousel` (imágenes) y, si quieres, también como vídeo-slideshow (`render` o
`package --video`) añadiendo música con `add_audio`.

| Plataforma | Tamaño | Máx. | Zona segura (y) |
|---|---|---|---|
| `instagram` | 1080×1350 (4:5) | 20 | 0,05–0,93 |
| `cuadrado` | 1080×1080 | 20 | 0,05–0,95 |
| `tiktok` | 1080×1920 (9:16) | 35 | 0,10–0,74 (abajo y a la derecha tapa la interfaz) |
| `tiktok34` | 1080×1440 (3:4) | 35 | 0,07–0,80 |

**Maquetas** (`layout`) y sus campos — los textos salen colocados, con tamaño, ajuste de líneas y colores del canal:
| layout | campos |
|---|---|
| `portada` | `kicker` (antetítulo), `title`, `body` |
| `texto` | `title`, `body` |
| `lista` | `title`, `items: [..]`, `numbered` |
| `cita` | `quote`, `author` |
| `dato` | `number` (p. ej. "85 %"), `body` |
| `cta` | `title`, `body` (si falta, la llamada a la acción del canal) |
| `imagen` | `caption` (pie opcional con caja) — para fotos a sangre |

`lint` de un carrusel usa sus reglas: 2–20 diapositivas (35 en TikTok), portada con gancho (titular ≥ 80 px, ≤ 10
palabras), ≤ 45 palabras por diapositiva, texto ≥ 30 px, dentro de la zona segura y sin pisarse, ≤ 2 tipografías,
llamada a la acción al final, imágenes con resolución suficiente y texto de publicación (longitud y nº de hashtags).

Receta de carrusel (`build`):
```json
{
  "name": "Séneca carta 13 (carrusel)", "canal": "nefralis",
  "carousel": {"platform": "instagram", "handle": "@cuenta", "transition": {"type": "slideleft", "dur": 0.3}},
  "slides": [
    {"layout": "portada", "kicker": "SÉNECA · CARTA 13", "title": "Sufres más en tu cabeza", "body": "5 ideas para no anticipar el dolor"},
    {"layout": "lista", "title": "Lo que dice", "items": ["…", "…", "…"]},
    {"file": "C:/img/estatua.jpg", "layout": "imagen", "caption": "Pie de foto"},
    {"layout": "cita", "quote": "…", "author": "Séneca"},
    {"layout": "cta", "title": "¿Te ha servido?"}
  ],
  "audio": [{"file": "C:/musica.wav", "role": "music"}],
  "publicacion": "C:/…/publicacion.json",
  "viralis": {"run": "…", "n": 1, "canal": "nefralis", "carpeta": "C:/…/produccion"}
}
```
Comprobar sin render: `lint` → `carousel <p> --only 1` (solo la portada, ~1 s) → `carousel <p>` y mira `_hoja.jpg`.

## Publicación (Noctguion)
- `set_publish` con `file` = el `publicacion.json` de la fase «paquete» deja título, alternativas, descripción, hashtags,
  instante de portada y sonido en tendencia **dentro del proyecto**: el usuario los ve y edita en la pestaña **Publicar**
  de Noctcut (con botones de copiar) y `get` los devuelve en `publicacion`.
- `package` deja todo listo para subir en la carpeta de la producción (`viralis.carpeta`/publicar): MP4 o imágenes,
  portada (fotograma en `portada_s`, o la 1.ª diapositiva), `descripcion.txt` y `paquete.json` con las rutas.
- `lint` de vídeo avisa si un proyecto de Noctguion no tiene texto de publicación o lleva > 15 hashtags.

### `fx` de un clip
`{ "look": "cine", "brightness": 0, "contrast": 1, "saturation": 1, "temp": 0, "hue": 0, "sepia": 0, "vignette": 0,
"blur": 0, "grain": 0, "sharpen": 0, "motion": {"type": "zoomin", "amount": 0.15}, "fadeIn": 0, "fadeOut": 0 }`
- **looks**: none, cine, calido, frio, drama, epico, bn, noir, vintage, sepia, vivo, desvaido, terror, neon, sueno, vhs
- **motion**: zoomin, zoomout, panleft, panright, panup, pandown, shake, pulse, punchin
### Impactos (`add_fx`)
flash, negro, shake, punch, glitch, rgb, bn, invert, blur, viñeta
### Transiciones
fade, fadeblack, fadewhite, dissolve, fadegrays, wipe*/slide*/smooth*/cover*/reveal* (left/right/up/down),
circleopen, circleclose, circlecrop, rectcrop, vertopen, horzopen, radial, zoomin, pixelize, hblur, distance,
squeezeh, squeezev, diagtl, diagbr, hlslice, hrslice, hlwind, hrwind (lista exacta: `catalog`)
### Audio (`afx`)
`"telefono"` o `{"preset": "eco", "pan": -0.3}` — telefono, radio, bajo_agua, lejano, eco, sala, catedral, graves, brillo, megafono, robot
### Textos
Plantillas: titulo, lower, impacto, etiqueta, cita, simple, caja, maquina, neon, contador, subtitulo, terror.
Animaciones: fade, pop, bounce, slide, drop, zoom, blur, typewriter, flicker, shake, wide, none.

Ejemplo:
```json
[
  {"op": "set_fx", "all": true, "fx": {"look": "cine"}},
  {"op": "set_fx", "id": 0, "fx": {"motion": {"type": "zoomin", "amount": 0.2}}},
  {"op": "set_transition", "id": 3, "type": "fadewhite", "dur": 0.3},
  {"op": "add_fx", "type": "flash", "start": 8.16},
  {"op": "add_sfx", "query": "boom grave", "start": 8.16, "volume": 0.9},
  {"op": "add_text", "template": "impacto", "text": "VUELVE.", "start": 8.2, "dur": 1.6},
  {"op": "set_role_volume", "role": "music", "factor": 0.7}
]
```

## Receta (`build`)
```json
{
  "name": "Mi vídeo", "aspect": "9:16", "fps": 30, "fit": "cover", "look": "cine",
  "clips": ["C:/a.mp4", {"file": "C:/b.mp4", "in": 1, "out": 4, "fx": {"motion": "zoomin"}, "transition": {"type": "fade", "dur": 0.4}, "muted": true}],
  "audio": [{"file": "C:/musica.wav", "start": 0, "volume": 0.8, "role": "music"}],
  "sfx": [{"start": 2.3, "query": "whoosh", "volume": 0.7}, {"start": 8.16, "file": "C:/boom.wav"}],
  "texts": [{"template": "titulo", "text": "Hola", "start": 0, "dur": 2}],
  "fx": [{"type": "flash", "start": 8.16}],
  "narration": [{"text": "Texto", "start": 0.5}],
  "script": "guion (opcional)", "viralis": {"run": "...", "n": 1}
}
```

## Detalles
- Noctcut vigila `bridge/inbox.json`; el conector escribe ahí (`reload` recarga el proyecto abierto conservando el cursor).
- Versiones: `proyectos/.versiones/<nombre>/` (`index.json` + `vNNNN.json`). Antes de cada cambio de Claude, si tú habías
  tocado el proyecto a mano, esos cambios se guardan como versión propia: nunca se pierde nada.
- `CAPLIS_OFFSCREEN=1` abre la ventana fuera de pantalla (pruebas).

## Novedades 28/11/2026
- **Looks**: pop (dibujo animado), dorado, tealorange, pastel, atardecer, hielo, matrix, retro80, comic, lavado.
- **Movimientos**: diagonal, zoomrapido (frena al final), rebote (golpe elástico al entrar), respira (zoom lento).
  Arreglo: un movimiento escrito solo por nombre (`"motion": "zoomin"`) ya usa su intensidad por defecto (antes casi 0).
- **Impactos**: flashamarillo, flashrosa, flashcian, flashrojo, saturado (subidón de color), arcoiris, oscurecer, calor.
- **Audio**: estadio, lofi, vintage, potente (compresión), susurro.
- **Plantillas de texto**: onomatopeya, bocadillo, cta_roblox, marcador, pregunta, dato. Fuente nueva: Lilita One.
- **Galería de pistas** (panel Sonidos): filtros Todas / Música / Efectos / Usadas / Sin usar y, en cada pista, en qué
  proyectos se ha usado (incluida la música de producciones que no está en la biblioteca). `carpeta recursos de Noctcut` entra en la biblioteca.
- **Master de audio** (toda la mezcla, al exportar): `{"op":"set_master","preset":"shorts"}` → `shorts` (−14 LUFS,
  picos −1 dBTP, compresión suave que pega voz+música+efectos), `fuerte` (−12, con pegada), `suave` (−16, narración),
  `cine` (−18, más rango: terror), `none`. También en el diálogo «Descargar vídeo». **Todo vídeo para subir lleva master**:
  shorts/fuerte en Solrak·Roblox y Nefralis, cine o suave en Mr Owl.
- **Audio por clip** nuevos: limpiar (quita ruido y sibilantes), locutor (voz de radio FM), terror (más grave + reverb
  oscura), fantasma, tension (trémolo), ancho (estéreo), boom (subgrave de cine), chipmunk, monstruo.
