/** Stickers con sonido nativos: el mensaje queda igual que el que mostró .captura de uno real. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { proto } from '@whiskeysockets/baileys';
import { Bot } from '../src/bot/bot.js';
import { Store } from '../src/lib/store.js';
import { loadConfig } from '../src/config.js';
import { describe, parseFields } from '../src/lib/protowire.js';
import { createSticker, toVoiceNote } from '../src/lib/media.js';
import { makeFixtures } from './helpers.js';

const silent = { debug() {}, info() {}, warn() {}, error() {} };

test('el bot arma y manda un sticker con sonido en un solo mensaje', async () => {
  const fx = await makeFixtures();
  const dir = await mkdtemp(path.join(tmpdir(), 'sabot-ss-'));
  try {
    const store = await Store.open(dir);
    const bot = new Bot({ config: loadConfig({ DATA_DIR: dir }), store, logger: silent });
    const uploads = [];
    const relayed = [];
    bot.attach({
      user: { id: '5215550000000:7@s.whatsapp.net' },
      waUploadToServer: async (file, { mediaType }) => {
        uploads.push(mediaType);
        return { mediaUrl: `https://mmg.whatsapp.net/v/${mediaType}?x=1`, directPath: `/v/t62.7118-24/123456789_${mediaType}abcdefgh.enc` };
      },
      relayMessage: async (jid, message, opts) => relayed.push({ jid, message, opts })
    });
    const st = await createSticker(fx.files['clip.mp4'], { maxSeconds: 10 });
    const voice = await toVoiceNote(fx.files['voice.ogg'], { maxSeconds: 30 });
    const sent = await bot.sendSoundStickerTo('5219990000000@s.whatsapp.net', st.webp, st.animated, voice);

    assert.deepEqual(uploads, ['sticker', 'audio']);
    assert.equal(relayed.length, 1, 'un solo mensaje');
    const { message, opts } = relayed[0];
    assert.equal(opts.messageId, sent.key.id);
    assert.ok(bot.sentIds.has(sent.key.id));
    assert.ok(message.stickerMessage, 'Baileys lo ve como sticker (tipo «media»)');
    assert.ok(!Object.hasOwn(message, 'stickerMessage'), 'pero el sticker no sale suelto fuera del envoltorio');

    const raw = Buffer.from(proto.Message.encode(message).finish());
    const top = parseFields(raw).map((f) => f.n).sort((a, b) => a - b);
    assert.deepEqual(top, [35, 134]);
    const tree = describe(raw);
    assert.match(tree, /^134 \{\n  1 \{\n    26 \{/m);
    assert.match(tree, /"image\/webp"/);
    assert.match(tree, /\n {6}26 \{\n {8}1 <url>\n {8}2 "audio\/ogg; codecs=opus"/);
    assert.match(tree, /17 \{\n {10}74 \{\n {12}1 1\n {12}2 <bytes 32 #A>/);
    assert.match(tree, /\n {8}7 <bytes 32 #A>/, 'como en uno real: el campo 74 lleva la clave del audio (su campo 7)');
    assert.ok(!/ptt|\n {8}6 1/.test(tree), 'el audio no va como nota de voz');
    assert.match(tree, /\n {8}18 <bytes 10>/, 'lleva su firma de streaming, como los reales');

    const back = proto.Message.decode(raw);
    assert.ok(back.messageContextInfo?.messageSecret?.length === 32);
    assert.equal(back.stickerMessage, null, 'quien no conoce el formato no ve un sticker suelto');
  } finally {
    await rm(dir, { recursive: true, force: true });
    await fx.cleanup();
  }
});
