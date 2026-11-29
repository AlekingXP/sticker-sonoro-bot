#!/usr/bin/env node
/**
 * Las capturas guardadas por .captura (data/capturas/*.bin).
 *
 *   node src/tools/capturas.js [n]            describe las últimas n (sin valores privados)
 *   node src/tools/capturas.js [n] --todo     con todos los valores (bytes en hex, direcciones completas)
 *   node src/tools/capturas.js --audio        prueba con qué tipo de llave se baja el audio del último sticker
 *                                             con sonido capturado (así sabemos cómo subir el nuestro)
 */
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { downloadContentFromMessage } from '@whiskeysockets/baileys';
import { loadEnvAndConfig } from '../config.js';
import { describe, parseFields } from '../lib/protowire.js';

const config = loadEnvAndConfig();
const dir = path.join(config.dataDir, 'capturas');
const args = process.argv.slice(2);
const files = (await readdir(dir).catch(() => [])).filter((f) => f.endsWith('.bin')).sort();
if (!files.length) {
  console.log(`No hay capturas en ${dir}. Usa .captura en WhatsApp.`);
  process.exit(0);
}

const field = (fields, n) => fields.find((f) => f.n === n);
const sub = (fields, n) => {
  const f = field(fields, n);
  return f && f.type === 'bytes' ? parseFields(f.value) : null;
};
const str = (f) => (f ? Buffer.from(f.value).toString('utf8') : '');

/** El stickerMessage y su audio dentro del campo 134 (o del 26 suelto). */
function soundParts(raw) {
  const top = parseFields(raw);
  const wrapped = sub(top, 134);
  const msg = wrapped ? sub(wrapped, 1) : top;
  const sticker = msg && sub(msg, 26);
  const audio = sticker && sub(sticker, 26);
  return { sticker, audio };
}

async function tryDownload(media, type) {
  const stream = await downloadContentFromMessage(media, type);
  const chunks = [];
  for await (const c of stream) chunks.push(c);
  return Buffer.concat(chunks);
}

if (args.includes('--audio')) {
  let found = null;
  for (const f of [...files].reverse()) {
    const { sticker, audio } = soundParts(await readFile(path.join(dir, f)));
    if (audio) {
      found = { f, sticker, audio };
      break;
    }
  }
  if (!found) {
    console.log('Ninguna captura trae un sticker con audio.');
    process.exit(0);
  }
  const { audio, sticker } = found;
  const media = { url: str(field(audio, 1)), directPath: str(field(audio, 9)), mediaKey: field(audio, 7)?.value };
  console.log(`== ${found.f}`);
  console.log(`ruta del audio:   ${media.directPath.split('/').slice(0, 3).join('/')}/…`);
  console.log(`ruta del sticker: ${str(field(sticker, 8)).split('/').slice(0, 3).join('/')}/…`);
  for (const type of ['audio', 'ptt', 'sticker', 'image', 'video', 'document', 'gif']) {
    try {
      const buf = await tryDownload(media, type);
      const head = buf.subarray(0, 4).toString('latin1');
      console.log(`${type.padEnd(9)} ✅ ${buf.length} bytes${head === 'OggS' ? ' (OGG, es el audio)' : ` (empieza con ${JSON.stringify(head)})`}`);
    } catch (err) {
      console.log(`${type.padEnd(9)} ❌ ${String(err?.message || err).slice(0, 80)}`);
    }
  }
  process.exit(0);
}

const full = args.includes('--todo');
const n = Number(args.find((a) => /^\d+$/.test(a)) || 3);
for (const f of files.slice(-n)) {
  console.log(`\n== ${f}`);
  console.log(describe(await readFile(path.join(dir, f)), { full, maxLines: 400 }));
}
