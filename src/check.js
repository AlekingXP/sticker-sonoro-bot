#!/usr/bin/env node
/**
 * Diagnóstico (`npm run check`): comprueba Node, ffmpeg, sharp y hace una conversión
 * real de prueba (imagen → sticker, vídeo → sticker animado, audio → nota de voz)
 * sin conectarse a WhatsApp.
 */
import sharp from 'sharp';
import { loadEnvAndConfig } from './config.js';
import { setFfmpegPath, checkFfmpeg, runFfmpeg, getFfmpegPath } from './lib/ffmpeg.js';
import { createSticker, toVoiceNote, setAnimatedEncoder, LIMITS, withTmp } from './lib/media.js';
import { readStickerMetadata, getWebpInfo } from './lib/webp.js';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

const config = loadEnvAndConfig();
let failed = false;
const ok = (msg) => console.log(`  ✅ ${msg}`);
const bad = (msg) => {
  failed = true;
  console.log(`  ❌ ${msg}`);
};

console.log('\n🔎 Diagnóstico de sticker-audio-bot\n');

const [major, minor] = process.versions.node.split('.').map(Number);
if (major > 20 || (major === 20 && minor >= 12)) ok(`Node.js ${process.versions.node}`);
else bad(`Node.js ${process.versions.node} — se necesita 20.12 o superior`);

ok(`sharp ${sharp.versions?.sharp || ''} (libvips ${sharp.versions?.vips || '?'})`);

if (config.ffmpegPath) setFfmpegPath(config.ffmpegPath);
const ff = await checkFfmpeg();
if (ff.ok) ok(`ffmpeg (${getFfmpegPath()}) con libwebp, libopus y libx264 · animado: ${ff.animatedEncoder}`);
else bad(`ffmpeg: faltan ${ff.missing.join(', ')} ${ff.error || ''}`);
setAnimatedEncoder(ff.animatedEncoder);

async function step(name, fn) {
  const t = Date.now();
  try {
    const detail = await fn();
    ok(`${name} — ${detail} (${Date.now() - t} ms)`);
  } catch (err) {
    bad(`${name} — ${err.message}`);
  }
}

if (ff.ok) {
  await step('Imagen → sticker', async () => {
    const img = await sharp({ create: { width: 1200, height: 800, channels: 3, background: '#3b82f6' } }).png().toBuffer();
    const st = await createSticker(img, { packName: 'Prueba', publisher: 'Diagnóstico' });
    const info = getWebpInfo(st.webp);
    if (info.width !== 512 || info.height !== 512 || st.webp.length > LIMITS.staticBytes) throw new Error('fuera de especificación');
    return `${info.width}×${info.height}, ${(st.webp.length / 1024).toFixed(1)} KB, paquete "${readStickerMetadata(st.webp)?.packName}"`;
  });

  await withTmp(async (dir) => {
    const video = path.join(dir, 'v.mp4');
    await runFfmpeg(['-y', '-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=25:d=4', '-f', 'lavfi', '-i', 'sine=f=660:d=4', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', video]);
    const buf = await readFile(video);
    await step('Vídeo → sticker animado', async () => {
      const st = await createSticker(buf, {});
      const info = getWebpInfo(st.webp);
      if (!info.animated || info.width !== 512 || st.webp.length > LIMITS.animatedBytes) throw new Error('fuera de especificación');
      return `${info.width}×${info.height} animado, ${(st.webp.length / 1024).toFixed(1)} KB`;
    });
    await step('Audio → nota de voz', async () => {
      const v = await toVoiceNote(buf, { maxSeconds: 30 });
      return `OGG/Opus ${(v.ogg.length / 1024).toFixed(1)} KB, ${v.seconds}s, onda de ${v.waveform.length} barras`;
    });
  });
}

console.log(failed ? '\n⚠️  Hay problemas que resolver antes de arrancar.\n' : '\n🎉 Todo listo. Arranca con: npm start\n');
process.exit(failed ? 1 : 0);
