# 🔊 Sticker Sonoro Bot

Bot de WhatsApp para crear **stickers estáticos, animados y _sonoros_** que cumplen al 100 % las especificaciones de WhatsApp (Android, iPhone y Web).

> **Sticker sonoro** = un sticker con un audio vinculado. Cuando alguien envía ese sticker en un chat donde está el bot, el bot responde al instante con su **nota de voz**. Guárdalo en ⭐ favoritos y úsalo como un botón de sonido.

---

## ⚠️ Antes de empezar: cómo funcionan de verdad los "stickers con audio"

WhatsApp **no permite meter sonido dentro de un sticker**: un sticker es una imagen WebP, sin pista de audio. Ninguna app ni bot puede cambiar eso. Lo que hacen las apps de "stickers con audio" es mandar el sticker y luego un audio.

Este bot lo hace bien:

1. Crea el sticker (o usa uno que ya tengas) y guarda su **huella SHA-256**, la misma que WhatsApp pone en cada mensaje de sticker.
2. Cuando **cualquiera** reenvía ese sticker (desde favoritos, reenviado, etc.), el bot reconoce la huella **sin descargar nada** y responde citándolo con la nota de voz.
3. La nota de voz es real: OGG/Opus mono, con **forma de onda** y duración. Se ve igual que una grabada con el micrófono.

**Límite honesto:** solo suena en chats donde esté el bot (grupos donde lo hayas añadido o chats con su número). Fuera de ellos es un sticker normal.

---

## ✨ Qué mejora respecto a los bots típicos de GitHub

| Problema habitual | Qué hace este bot |
|---|---|
| Stickers que salen en blanco en iPhone o "no se pueden enviar" por pesar demasiado | Lienzo **exacto de 512×512**, estáticos **≤ 100 KB**, animados **≤ 500 KB y ≤ 10 s**, con compresión por pasos hasta que cabe |
| Vídeos largos que fallan sin explicación | Se recortan a 10 s y se avisa ✂️ |
| Stickers deformados o mal recortados | Modo normal (sin deformar, fondo transparente), **recorte inteligente** que enfoca lo importante y modo **círculo** con bordes suavizados |
| Notas de voz que no se reproducen en iOS o sin forma de onda | OGG/Opus 48 kHz, `ptt`, duración y **forma de onda de 64 barras** calculadas por el bot |
| Volumen dispar y silencio al inicio en los audios | **Normalización de volumen** (loudnorm) y **recorte de silencio inicial** |
| Dependencia de librerías abandonadas para el EXIF | Escritor **propio** del contenedor RIFF/WebP con metadatos de paquete/autor/emojis (sin dependencias nativas) |
| Se cae al reconectar o se queda colgado | Reconexión con espera exponencial, manejo de sesión cerrada/reemplazada, caché de reintentos (`getMessage`) |
| Un vídeo pesado congela el bot | **Cola de trabajos** con límite de conversiones simultáneas + anti-spam por usuario y por chat |
| No funciona con los nuevos IDs de WhatsApp (LID) | Construido sobre **Baileys 7**: dueños y admins se reconocen por número aunque el mensaje llegue con LID |
| Permisos inexistentes | Solo el creador, un admin del grupo o el dueño pueden quitar un sonido o cambiar la reproducción automática |
| Sin pruebas | **37 pruebas automáticas** (conversión real con ffmpeg + flujos completos del bot con un WhatsApp simulado) y un `npm run check` de diagnóstico |

---

## 🧾 Comandos

Prefijos por defecto: `.` `!` `/` `#` (configurable).

### 🖼️ Stickers
| Comando | Qué hace |
|---|---|
| `.s` | En el pie de una foto/GIF/vídeo, o respondiendo a uno → sticker |
| `.s crop` · `.s circulo` | Recorte cuadrado inteligente · sticker redondo |
| `.s Mi pack\|Mi nombre` | Paquete y autor personalizados |
| `.take Pack\|Autor` | Responde a un sticker para cambiarle paquete/autor (si era sonoro, **conserva el sonido**) |
| `.toimg` | Sticker → imagen, o → vídeo si es animado |

### 🔊 Stickers sonoros
| Comando | Qué hace |
|---|---|
| `.sa` | Respondiendo a un **vídeo con sonido** → sticker + audio en un paso |
| `.sa` | Respondiendo a una **foto, GIF o sticker** → el bot te pide el audio (nota de voz, canción o vídeo) |
| `.sa` | Respondiendo a un **audio** → el bot te pide la imagen |
| `.sa nombre` · `.sa circulo` | Ponle nombre · hazlo redondo |
| `.sonidos` | Lista los sonoros del chat. `.sonidos 3` reenvía el n.º 3 para guardarlo en favoritos |
| `.quitarsonido` | Responde a un sticker para quitarle el audio |
| `.autoaudio on/off` | Activa o desactiva que suenen solos en este chat (en grupos solo admins) |
| `.cancelar` | Cancela un sticker sonoro a medias |

> Truco: si haces `.sa` sobre un sticker **que ya existe**, el bot lo vincula **tal cual**. El sticker que ya tienes en favoritos pasa a sonar sin tener que guardar uno nuevo.

### 🎙️ Otros
`.nota` (audio/vídeo → nota de voz) · `.menu` · `.estado` · `.ping`

En **chats privados**, cualquier foto, GIF o vídeo que le mandes al bot sin comando se convierte en sticker automáticamente (`AUTO_STICKER_PRIVATE`).

---

## 🚀 Instalación

Requisitos: **Node.js 20.12+** y **ffmpeg** (con libwebp, libopus y libx264; las versiones normales los traen).

```bash
git clone <tu-repo> sticker-audio-bot && cd sticker-audio-bot
npm install
cp .env.example .env      # edita OWNER_NUMBERS, PACK_NAME, etc.
npm run check             # diagnóstico: prueba conversiones reales sin conectarse
npm start
```

Instalar ffmpeg:
- **Ubuntu/Debian:** `sudo apt install ffmpeg`
- **Windows:** `winget install ffmpeg` (o define `FFMPEG_PATH` en `.env`)
- **macOS:** `brew install ffmpeg`
- **Termux (Android):** `pkg install nodejs-lts ffmpeg`. Si `sharp` no instala, prueba `npm install --cpu=wasm32 sharp` (no está probado en Termux).

### Vincular el número
- **Con QR** (por defecto): aparece en la terminal. En el teléfono: *WhatsApp → Dispositivos vinculados → Vincular dispositivo*.
- **Con código** (útil en servidores o en el mismo teléfono): pon `PAIRING_NUMBER=5215512345678` en `.env`. El bot imprime un código de 8 caracteres. En el teléfono: *Vincular dispositivo → Vincular con número de teléfono*.

La sesión se guarda en `auth/`. **No la compartas**: da acceso a la cuenta.

### Docker
```bash
cp .env.example .env
docker compose up -d --build
docker compose logs -f      # para ver el QR o el código
```
Los datos persisten en `./bot-data/`.

### Mantenerlo encendido sin Docker
```bash
npm i -g pm2 && pm2 start src/index.js --name sticker-bot && pm2 save
```

---

## ⚙️ Configuración (`.env`)

| Variable | Por defecto | Descripción |
|---|---|---|
| `OWNER_NUMBERS` | — | Dueños, separados por comas (solo dígitos con código de país) |
| `PAIRING_NUMBER` | — | Si se define, vincula con código en vez de QR |
| `PREFIXES` | `.,!,/,#` | Prefijos de comando |
| `PACK_NAME` / `PACK_AUTHOR` | `Sticker Sonoro Bot` / `{name}` | Metadatos. `{name}` = nombre de quien lo pide |
| `PUBLIC_MODE` | `true` | `false` = solo responde a los dueños |
| `AUTO_STICKER_PRIVATE` | `true` | Sticker automático por privado |
| `AUTO_PLAY_DEFAULT` | `true` | Reproducción automática por defecto en cada chat |
| `MAX_STICKER_SECONDS` | `10` | Duración de los animados (máx. 10) |
| `MAX_AUDIO_SECONDS` | `30` | Duración máxima del audio de un sonoro |
| `MAX_DOWNLOAD_MB` | `50` | Tamaño máximo de archivo a procesar |
| `PENDING_TIMEOUT_SEC` | `120` | Tiempo para mandar la 2.ª parte de un `.sa` |
| `PLAY_COOLDOWN_SEC` / `USER_COOLDOWN_SEC` | `3` / `3` | Anti-spam |
| `MAX_JOBS` | nº CPUs (máx. 4) | Conversiones simultáneas |
| `NORMALIZE_AUDIO` / `TRIM_SILENCE` | `true` / `true` | Procesado de audio |
| `REACTIONS` | `true` | Reacciones ⏳ ✅ ❌ |
| `AUTH_DIR` / `DATA_DIR` | `auth` / `data` | Rutas de sesión y datos |
| `FFMPEG_PATH` | `ffmpeg` | Ruta a ffmpeg |
| `LOG_LEVEL` / `BAILEYS_LOG_LEVEL` | `info` / `silent` | Registro |

---

## 🧱 Estructura

```
src/
  index.js          Conexión (QR/código), reconexión, eventos
  config.js         Lectura de .env
  check.js          Diagnóstico (npm run check)
  bot/
    bot.js          Enrutado, sesiones de .sa, reproducción automática, permisos, envíos
    commands.js     Todos los comandos y el menú
    message.js      Lectura de mensajes de Baileys (citas, efímeros, ver una vez, documentos…)
  lib/
    media.js        Imagen/GIF/vídeo → WebP, sticker → imagen/vídeo, audio → nota de voz
    webp.js         Contenedor RIFF/WebP y metadatos EXIF de stickers (JS puro)
    ffmpeg.js       Ejecución de ffmpeg con tiempos límite y sondeo de archivos
    store.js        Base de datos JSON con escritura atómica + audios en disco
    util.js         Cola de trabajos, LRU, anti-spam
test/               Pruebas (node --test)
```

Datos guardados en `data/`: `db.json` (vínculos sticker → audio, ajustes por chat, estadísticas) y `sounds/` (audios `.ogg` y copia de cada sticker sonoro `.webp`).

## 🧪 Pruebas

```bash
npm test
```
Generan sus propios vídeos, fotos y audios con ffmpeg y comprueban, entre otras cosas, que:
- todos los stickers miden 512×512, pesan menos que el límite y llevan EXIF válido;
- un vídeo de 12 s se recorta a ≤ 10 s y cada frame dura ≥ 8 ms;
- el flujo `.sa` completo (1 y 2 pasos) guarda el vínculo y que al reenviar el sticker otro usuario suena el audio citándolo;
- se respetan permisos, anti-spam, modo privado, LID y persistencia.

---

## ❓ Problemas frecuentes

- **"ffmpeg no está disponible"**: instálalo o pon su ruta en `FFMPEG_PATH`. `npm run check` te dice qué falta.
- **El sticker sonoro no suena**: el bot tiene que estar en ese chat, `.autoaudio` debe estar `on` y hay un enfriamiento de `PLAY_COOLDOWN_SEC` por chat. Si editaste el sticker con otra app, cambia su huella: vuelve a vincularlo con `.sa`.
- **"Conexión reemplazada"**: el bot se está ejecutando dos veces con la misma sesión. Deja solo una.
- **Se cerró la sesión**: el bot borra `auth/` y muestra un QR nuevo.

## ⚖️ Aviso

Este proyecto usa [Baileys](https://github.com/WhiskeySockets/Baileys), una librería **no oficial** de WhatsApp Web. Automatizar una cuenta personal va contra los Términos de WhatsApp y puede acabar en **bloqueo del número**. Usa un número secundario, no envíes spam y úsalo bajo tu responsabilidad.

## 🙏 Créditos

- [Baileys](https://github.com/WhiskeySockets/Baileys) (MIT): conexión con WhatsApp.
- [sharp](https://sharp.pixelplumbing.com/) y [FFmpeg](https://ffmpeg.org/): procesado de imagen, vídeo y audio.
- Especificación de stickers de [WhatsApp/stickers](https://github.com/WhatsApp/stickers) y el formato EXIF de metadatos que popularizó la comunidad (p. ej. *wa-sticker-formatter*). Aquí está reimplementado desde cero.

Licencia MIT.
