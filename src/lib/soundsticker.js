/**
 * Stickers con sonido de verdad: el formato nuevo de WhatsApp (noviembre de 2026), un solo mensaje con el ícono de
 * la bocina, en vez de sticker + nota de voz.
 *
 * Baileys todavía no conoce este formato. Lo armamos a mano con lo que mostró .captura de uno real:
 *
 *   Message {
 *     35  messageContextInfo { … messageSecret }
 *     134 (nuevo) {                          ← como FutureProofMessage: { 1: Message }
 *       1 Message {
 *         26 stickerMessage {                 ← el sticker de siempre (url, claves, image/webp, isAnimated…)
 *           26 (nuevo) audioMessage {         ← su audio: audio/ogg; codecs=opus, seconds, claves propias
 *             17 contextInfo { 74 (nuevo) { 1: 1, 2: la clave del mismo audio (su mediaKey) } }
 *           }
 *         }
 *       }
 *     }
 *   }
 *
 * Como protobufjs no puede escribir campos que no conoce, los campos nuevos se escriben como bytes ya armados y
 * se pegan al final del mensaje (protobuf admite los campos en cualquier orden).
 */
import { randomBytes } from 'node:crypto';

export const SOUND_STICKER_FIELD = 134; // Message: el envoltorio nuevo
export const STICKER_AUDIO_FIELD = 26; // StickerMessage: el audio
export const AUDIO_LINK_FIELD = 74; // ContextInfo del audio: { 1: 1, 2: huella }

/** Campos crudos que se agregan al codificar un mensaje: [{ n, bytes }]. */
export const RAW_FIELDS = Symbol.for('sticker-sonoro-bot.rawFields');

function varint(n) {
  const out = [];
  let v = BigInt(n);
  do {
    let b = Number(v & 0x7fn);
    v >>= 7n;
    if (v) b |= 0x80;
    out.push(b);
  } while (v);
  return Buffer.from(out);
}

/** Un campo de bytes (tipo 2): etiqueta + largo + contenido. */
export function lenField(n, bytes) {
  const body = Buffer.from(bytes);
  return Buffer.concat([varint((n << 3) | 2), varint(body.length), body]);
}

/** Un campo numérico (tipo 0). */
export function varintField(n, value) {
  return Buffer.concat([varint(n << 3), varint(value)]);
}

let installedEncode = false;

/** Hace que proto.Message.encode escriba también los campos crudos de RAW_FIELDS (una sola vez). */
export function installRawEncode(proto) {
  if (installedEncode || !proto?.Message?.encode) return;
  const original = proto.Message.encode;
  proto.Message.encode = function encodeWithRawFields(message, writer) {
    const w = original.call(this, message, writer);
    const extra = message?.[RAW_FIELDS];
    if (Array.isArray(extra)) for (const f of extra) w.uint32(((f.n << 3) | 2) >>> 0).bytes(f.bytes);
    return w;
  };
  installedEncode = true;
}

/**
 * Arma el mensaje del sticker con sonido a partir del sticker y el audio ya subidos a WhatsApp
 * (los objetos que devuelve prepareWAMessageMedia). Devuelve un objeto para sock.relayMessage.
 *
 * `link` va en el contextInfo del audio: en uno real es la clave del mismo audio (mediaKey).
 */
export function buildSoundStickerMessage(proto, { stickerMessage, audioMessage, link }) {
  const audio = { ...audioMessage };
  delete audio.ptt;
  delete audio.waveform;
  delete audio.contextInfo;
  const audioBytes = Buffer.concat([
    Buffer.from(proto.Message.AudioMessage.encode(proto.Message.AudioMessage.fromObject(audio)).finish()),
    ...(link ? [lenField(17, lenField(AUDIO_LINK_FIELD, Buffer.concat([varintField(1, 1), lenField(2, link)])))] : [])
  ]);
  const stickerBytes = Buffer.concat([
    Buffer.from(proto.Message.StickerMessage.encode(proto.Message.StickerMessage.fromObject(stickerMessage)).finish()),
    lenField(STICKER_AUDIO_FIELD, audioBytes)
  ]);
  const inner = lenField(26, stickerBytes); // Message { stickerMessage }
  const wrapper = lenField(1, inner); // { 1: Message }

  // Baileys decide el tipo del envío («media», «sticker») mirando message.stickerMessage. Se le deja ver el
  // sticker por el prototipo (protobufjs solo escribe propiedades propias), así no sale repetido fuera del envoltorio.
  const view = Object.create({ stickerMessage });
  view.messageContextInfo = { messageSecret: randomBytes(32) };
  view[RAW_FIELDS] = [{ n: SOUND_STICKER_FIELD, bytes: wrapper }];
  return view;
}
