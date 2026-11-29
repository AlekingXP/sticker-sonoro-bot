---
name: stickers-con-sonido
description: "Todo sobre el bot de stickers del dueño (repo sticker-sonoro-bot): stickers con sonido de WhatsApp (formato nuevo de nov 2026, ícono de bocina) y la receta fija que funciona, cómo investigar un formato nuevo con .captura/.prueba, grupos por link, canal, número compartido con Alex (Aleking), despliegue en el VPS y cómo guiar al dueño. Úsalo para cualquier cambio o duda sobre el bot de stickers, stickers con audio, su integración con Aleking, o si WhatsApp cambia el formato."
---
# Stickers con sonido de WhatsApp

Repo del bot: `AlekingXP/sticker-sonoro-bot` (Node 20+, Baileys 7, ffmpeg). En el VPS vive en `/opt/sticker-bot` como servicio `sticker-bot` (usuario `stickerbot`, datos en `/var/lib/sticker-bot`). Alex (Aleking, repo ARLEKING) habla con él por su API local `http://127.0.0.1:8787`.

## Estado (29 nov 2026)

**Funciona.** Probado en el iPhone del dueño: `.sa` manda un solo sticker con la bocina, suena al tocarlo y se guarda en favoritos con su audio (ícono de onda). Señal de que salió nativo: el bot contesta «¡Sticker **con sonido** listo!». Si contesta «¡Sticker **sonoro** listo!» y llega una nota de voz aparte, o el bot del VPS no está actualizado o el envío nativo falló (el registro dice «No pude mandar el sticker con sonido nativo»).

## Comandos del bot

| Comando | Quién | Qué hace |
|---|---|---|
| `.sa [nombre]` | todos* | Video con sonido → sticker con sonido (un mensaje con bocina). Foto/GIF/sticker → pide el audio; audio → pide la imagen |
| `.sa largo [nombre]` | todos* | En prueba: hasta 60 s de video y audio (escalera `LONG_ATTEMPTS` en media.js, hasta 1 MB) |
| `.s [crop/circulo] [Pack\|Autor]` | todos* | Foto/GIF/video → sticker 512×512 |
| `.sonidos [n]` | todos* | Lista los sonoros; `.sonidos 3` manda el 3 (con sonido) |
| `.take`, `.toimg`, `.nota`, `.quitarsonido`, `.autoaudio`, `.cancelar`, `.menu`, `.estado`, `.ping` | todos* | Lo de siempre |
| link de grupo por privado · `.unirse <link>` | dueño | Entra solo al grupo y saluda |
| `.canal …` | dueño | Publica en su canal (sticker + nota de voz) |
| `.captura`, `.prueba`, `.repetir [audio/sticker]` | dueño | Investigar el formato (ver abajo) |

\* En **grupos** cualquiera (`PUBLIC_GROUPS=true`). Por **privado**, con número compartido (`PUBLIC_MODE=false`), solo el dueño.

## Qué es

Desde noviembre de 2026, WhatsApp tiene **stickers con sonido**: un solo mensaje con el sticker y su audio adentro, con un ícono de bocina 🔈. Suena al tocarlo y se guarda en ⭐ favoritos con su audio (en favoritos se ve un ícono de onda). En iPhone casi nadie puede crearlos; el bot sí puede. `.sa` los manda así.

Baileys **no conoce** este formato. Lo armamos a mano a partir de uno real capturado.

## El formato (visto con .captura)

```
Message
 ├─ 35  messageContextInfo { messageSecret (32 bytes al azar) }
 └─ 134 (nuevo, como FutureProofMessage) { 1: Message
        └─ 26 stickerMessage { url, sha, claves, image/webp, 512x512, isAnimated, stickerSentTs…
               └─ 26 (nuevo) audioMessage {
                      1 url · 2 "audio/ogg; codecs=opus" · 3 fileSha256 · 4 fileLength · 5 seconds
                      7 mediaKey · 8 fileEncSha256 · 9 directPath · 10 mediaKeyTimestamp
                      17 contextInfo { 74 (nuevo) { 1: 1, 2: la MISMA mediaKey del audio } }
                      18 streamingSidecar (10 bytes por cada 64 KiB) } } }
```

- Sin `ptt` y sin forma de onda en el audio.
- El sticker NO va también suelto fuera del 134: quien no conoce el formato no ve nada raro.

## La receta fija (la de la prueba 3 que sonó en el iPhone)

`RECIPE` en `src/lib/soundsticker.js`: **no la cambies sin volver a probar con `.prueba` en un teléfono.**

1. Subir el sticker con `prepareWAMessageMedia({ sticker: webp, isAnimated, width: 512, height: 512, mimetype: 'image/webp' })`, y ponerle `stickerSentTs = Date.now()`.
2. Subir el audio OGG/Opus como **`audio`** (llaves HKDF «WhatsApp Audio Keys», ruta `t62.7114-24`), con `seconds`. Envolver `upload` para guardar el archivo cifrado (hace falta para la firma).
3. `streamingSidecar` con la receta **`ivBody`** (`src/lib/sidecar.js`): HMAC-SHA256(macKey del audio, tramo) → primeros 10 bytes, con tramos de 64 KiB + 16 bytes de solape sobre `IV + archivo cifrado sin sus 10 bytes de firma final`. (El sticker real capturado usa `ivBodyMac`, con la firma final incluida; los dos suenan, pero la probada en el iPhone es `ivBody`.)
4. Audio = `AudioMessage.encode(audio sin ptt/waveform/contextInfo)` + campo crudo 17 → 74 `{1:1, 2: mediaKey del audio}`.
5. Sticker = `StickerMessage.encode(sticker)` + campo crudo 26 con los bytes del audio.
6. Mensaje = `{ messageContextInfo: { messageSecret } }` + campo crudo 134 = `{1: {26: sticker}}`.

Trucos de implementación (todos en `src/lib/soundsticker.js` y `src/bot/bot.js`):
- **Campos crudos:** `installRawEncode(proto)` parchea `proto.Message.encode` para escribir al final los campos de `message[Symbol.for('sticker-sonoro-bot.rawFields')]` con `writer.uint32((n << 3) | 2).bytes(bytes)`. Funciona también dentro de `deviceSentMessage` (envío a los otros dispositivos de la cuenta).
- **Tipo de envío:** Baileys pone `type="media"` y `mediatype="sticker"` mirando `message.stickerMessage`. Se le deja ver con `Object.create({ stickerMessage })`: protobufjs solo escribe propiedades propias, así el sticker no sale repetido.
- Se manda con `sock.relayMessage(jid, mensaje, { messageId: generateMessageIDV2(...) })`, y se guarda en `sentCache` por si piden reintento.
- **Si falla el envío**, el bot manda el clásico (sticker + nota de voz). En **canales** siempre va el clásico (ahí la media no se cifra; el formato nuevo no está probado).

## Duración

- Animados normales: 500 KB y 10 s (estándar de WhatsApp para stickers). La escalera `VIDEO_ATTEMPTS` baja calidad hasta caber.
- El sticker con sonido real capturado pesaba ~790 KB: para los nativos WhatsApp acepta más. `.sa largo` prueba hasta 60 s / 1 MB (un video de 60 s con mucho movimiento quedó en ~860 KB en ~12 s de proceso). **Pendiente confirmar en el iPhone del dueño** si suena y se ve completo; si sí, se puede volver el modo normal.

## Si WhatsApp cambia el formato: cómo investigar

Todo es del dueño y se usa en el chat con el bot:

1. `.captura` → reenviarle un sticker con sonido hecho en WhatsApp. El bot describe el protobuf campo por campo, **incluidos los campos que Baileys no conoce** (los detecta porque al volver a codificar faltan bytes). Guarda el `.bin` en `/var/lib/sticker-bot/data/capturas/`.
2. En el VPS: `cd /opt/sticker-bot && sudo -u stickerbot node src/tools/capturas.js 1` (letras `#A`, `#B` marcan bytes repetidos: así se vio que el campo 74 es la mediaKey del audio). `--todo` muestra todos los valores. `--audio` baja el audio real probando cada tipo de llave y compara las recetas de firma de streaming.
3. `.repetir` reenvía el real tal cual (si suena, el envío funciona). `.repetir audio` = sticker real + nuestro audio; `.repetir sticker` = nuestro sticker + audio real.
4. `.prueba` (respondiendo a un sticker sonoro del bot) hace las 3 variantes de una vez y revisa la firma. Dile al dueño que toque la bocina de cada una y diga cuál suena y con qué voz.

Lo que aprendimos en el camino:
- Si llega con bocina pero **no suena** y en favoritos sale **sin la onda**, el teléfono no pudo usar el audio: revisa el audio (llaves, campo 74, firma de streaming), no el envío.
- Un mismo audio/sticker cacheado en el teléfono puede confundir; usa un sticker nuevo para cada prueba.
- Las pruebas no sirven si el bot del VPS no está actualizado: pide siempre `git log --oneline -1` y compara con el commit esperado.

## Despliegue y actualización (comandos para el dueño)

- Instalar: `sudo git clone -b <rama> https://github.com/AlekingXP/sticker-sonoro-bot /opt/sticker-bot && sudo SHARED=s BOT=<número de Alex> bash /opt/sticker-bot/deploy/instalar-vps.sh`
- Actualizar el bot: `cd /opt/sticker-bot && sudo git pull && sudo systemctl restart sticker-bot && git log --oneline -1`
- Vincular: `sudo journalctl -u sticker-bot -f` → código de 8 letras → en el teléfono de Alex: Dispositivos vinculados › Vincular con número de teléfono.
- **Aleking corre desde una copia instalada en `/opt/aleking`**: `git pull` + reiniciar NO basta. Usa `cd ~/ARLEKING && git pull && sudo bash aleking/deploy/install.sh aleking.ale-king-xp.net`.

## Grupos por link

- El dueño manda por privado al bot (el chat de Alex) un link `https://chat.whatsapp.com/…` → `groupGetInviteInfo` + `groupAcceptInvite`, saluda en el grupo (`GROUP_GREETING`) y le confirma. También `.unirse <link>` y `POST /api/groups/join { link }`.
- Errores explicados: link caducado (404/406/410), ya está (409), no lo dejan (401/403). Si el grupo pide aprobación, queda la solicitud.
- En grupos cualquiera usa los comandos aunque `PUBLIC_MODE=false` (`PUBLIC_GROUPS`, por defecto true); los del dueño siguen siendo del dueño. Hay anti-spam por usuario.
- Alex ignora los mensajes que son solo un link de grupo (los atiende el bot).

## Número compartido con Alex

El bot y Alex usan **el mismo número** (dos dispositivos vinculados). Por eso:
- Bot: `SHARED_NUMBER=true` (ignora lo que manda la misma cuenta), `PUBLIC_MODE=false`, `AUTO_STICKER_PRIVATE=false` → solo contesta a sus comandos y a la otra parte de un `.sa`.
- Alex (`aleking/stickers.py`, `is_bot_command`): ignora todo mensaje que empiece con punto y letra (`.sa`, `.canal`, comandos nuevos), los que son solo un link de grupo y la nota de voz que el bot espera (`GET /api/pending`).
- Para crear un sticker: en el chat de Alex, mandar el video con `.sa nombre`.

## Canal de WhatsApp

- El número del bot (el de Alex) tiene que ser **administrador** del canal.
- `.canal <enlace>` lo guarda; `.canal` respondiendo a un sticker/foto/video lo publica; `.canal risa` publica un sonoro por nombre; `mudo` = sin audio.
- Alex: herramientas `ver_stickers` y `sticker_al_canal` (pide el sí antes de publicar, cuenta en el tope diario), con `ALEKING_STICKERS_TOKEN` en `/etc/aleking/pc.env` (lo pone el instalador).

## Cómo guiar al dueño (lo que aprendimos)

- Él no programa: dale comandos completos para copiar y pegar, y dile qué debe salir («la última línea debe empezar con `abc1234`»).
- Antes de cualquier prueba, que actualice y confirme la versión: `cd /opt/sticker-bot && sudo git pull && sudo systemctl restart sticker-bot && git log --oneline -1`. Varias pruebas fallaron solo porque el VPS tenía la versión vieja.
- Las pruebas en WhatsApp son **respondiendo** al sticker del bot (dejar presionado › Responder), en el chat de Alex RPJ AI.
- Junta las pruebas en un solo comando (`.prueba`) en vez de pedirle muchos pasos.
- Pídele capturas tapando números; no repitas números, IPs ni nombres de su servidor.

## Reglas

- Tokens y códigos de vinculación nunca en el chat; en capturas, tapar números de teléfono.
- No cambiar `RECIPE` sin `.prueba` en un teléfono real.
- Lo nuevo que se aprenda, a la memoria privada de Aleking (`python -m aleking.notes add …` + `python -m aleking.pack`).
