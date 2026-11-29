/**
 * Núcleo del bot: enruta mensajes, mantiene las sesiones de "sticker sonoro" a medias,
 * reproduce automáticamente el audio de los stickers sonoros y envía las respuestas.
 *
 * No depende de la conexión: recibe el socket con `attach(sock)`, así sobrevive a las
 * reconexiones y se puede probar con un socket falso.
 */
import { isJidBroadcast, isJidNewsletter, jidNormalizedUser } from '@whiskeysockets/baileys';
import * as mediaLib from '../lib/media.js';
import { UserError } from '../lib/errors.js';
import { createLimiter, LruMap, Cooldown, fold, sha256b64 } from '../lib/util.js';
import { parseMessage, parseCommand, downloadMedia, isVisual, isSound, userPart } from './message.js';
import { buildCommands } from './commands.js';

const IGNORED_TYPES = new Set([
  'protocolMessage',
  'reactionMessage',
  'senderKeyDistributionMessage',
  'pollUpdateMessage',
  'messageContextInfo'
]);

export class Bot {
  constructor({ config, store, logger, download = downloadMedia, media = mediaLib }) {
    this.config = config;
    this.store = store;
    this.log = logger;
    this.downloader = download;
    this.media = media;
    this.sock = null;
    this.cpu = createLimiter(config.maxJobs); // trabajos pesados (ffmpeg / sharp)
    this.sentIds = new LruMap(3000); // ids enviados por el bot (para ignorar su propio eco)
    this.sentCache = new LruMap(500); // contenido enviado, para reintentos de descifrado
    this.groupCache = new LruMap(300);
    this.pending = new Map();
    this.cooldowns = new Cooldown();
    this.startedAt = Date.now();
    this.commands = buildCommands(this);
    this.commandIndex = new Map();
    for (const cmd of this.commands) {
      for (const name of [cmd.name, ...(cmd.aliases || [])]) this.commandIndex.set(fold(name), cmd);
    }
  }

  attach(sock) {
    this.sock = sock;
  }

  get meJid() {
    return this.sock?.user?.id ? jidNormalizedUser(this.sock.user.id) : '';
  }

  get prefix() {
    return this.config.prefixes[0] || '.';
  }

  /** Para la opción `getMessage` de Baileys (reintentos cuando alguien no pudo descifrar). */
  getMessage(key) {
    return this.sentCache.get(key?.id);
  }

  /* ================================================================ */
  /* Enrutado                                                         */
  /* ================================================================ */

  async handle(msg) {
    try {
      await this.#route(msg);
    } catch (err) {
      this.log.error('Error manejando mensaje:', err?.stack || err);
    }
  }

  async #route(msg) {
    if (!msg?.message || !msg.key?.remoteJid) return;
    const jid = msg.key.remoteJid;
    if (jid === 'status@broadcast' || isJidBroadcast(jid) || isJidNewsletter(jid)) return;
    if (msg.key.id && this.sentIds.has(msg.key.id)) return; // eco de algo que envió el bot

    const m = parseMessage(msg, this.meJid);
    if (!m.type || IGNORED_TYPES.has(m.type)) return;

    const cmd = parseCommand(m.text, this.config.prefixes);
    const def = cmd ? this.commandIndex.get(cmd.name) : null;

    // 1) ¿Es la parte que faltaba de un sticker sonoro?
    if (!def && (await this.#continuePending(m))) return;

    // 2) Comandos
    if (def) return this.#runCommand(def, m, cmd);

    // 3) Sticker con sonido vinculado → reproducir
    if (m.media?.kind === 'sticker') return this.#autoPlay(m);

    // 4) En privado, foto/GIF/vídeo sin comando → sticker automático
    if (!m.isGroup && !m.fromMe && this.config.autoStickerPrivate && ['image', 'gif', 'video'].includes(m.media?.kind)) {
      return this.#runCommand(this.commandIndex.get('s'), m, { name: 's', args: [], argText: '', auto: true });
    }
  }

  async #runCommand(def, m, cmd) {
    const owner = this.isOwner(m);
    if (!this.config.publicMode && !owner) return;
    if (def.ownerOnly && !owner) return this.reply(m, '🔒 Solo el dueño del bot puede usar ese comando.');
    if (def.heavy && !owner && !this.cooldowns.take(`user:${m.sender}`, this.config.userCooldownSec)) {
      return this.react(m, '🐢');
    }
    this.log.info(`${m.isGroup ? 'grupo' : 'privado'} ${userPart(m.senderAlt || m.sender)} → ${cmd.auto ? '(auto) ' : ''}${def.name} ${cmd.argText || ''}`.trim());
    try {
      await def.run({ bot: this, m, ...cmd, cmd });
    } catch (err) {
      await this.fail(m, err);
    }
  }

  async fail(m, err) {
    if (err instanceof UserError) {
      await this.safe(() => this.reply(m, `⚠️ ${err.message}`));
    } else {
      this.log.error('Fallo en comando:', err?.stack || err);
      await this.safe(() => this.reply(m, '❌ Algo salió mal procesando eso. Inténtalo de nuevo o con otro archivo.'));
    }
    await this.react(m, '❌');
  }

  async safe(fn) {
    try {
      return await fn();
    } catch (err) {
      this.log.warn('No se pudo enviar un mensaje:', err?.message || err);
      return null;
    }
  }

  /* ================================================================ */
  /* Envío                                                            */
  /* ================================================================ */

  async send(jid, content, options = {}) {
    if (!this.sock) throw new Error('El bot no está conectado');
    const sent = await this.sock.sendMessage(jid, content, options);
    if (sent?.key?.id) {
      this.sentIds.set(sent.key.id, true);
      if (sent.message) this.sentCache.set(sent.key.id, sent.message);
    }
    return sent;
  }

  sendOptions(m, quoted = m.msg) {
    const opts = {};
    if (quoted) opts.quoted = quoted;
    if (m.expiration) opts.ephemeralExpiration = m.expiration; // respeta los mensajes temporales del chat
    return opts;
  }

  reply(m, text) {
    return this.send(m.chat, { text }, this.sendOptions(m));
  }

  async react(m, emoji) {
    if (!this.config.reactions) return;
    await this.safe(() => this.send(m.chat, { react: { text: emoji, key: m.msg.key } }));
  }

  sendSticker(m, webp, animated, quoted = m.msg) {
    return this.send(m.chat, { sticker: webp, isAnimated: !!animated, width: 512, height: 512, mimetype: 'image/webp' }, this.sendOptions(m, quoted));
  }

  async sendVoice(m, voice, quoted = m.msg) {
    await this.safe(() => this.sock.sendPresenceUpdate?.('recording', m.chat));
    return this.send(
      m.chat,
      { audio: voice.ogg, mimetype: 'audio/ogg; codecs=opus', ptt: true, seconds: voice.seconds, waveform: voice.waveform },
      this.sendOptions(m, quoted)
    );
  }

  /* ================================================================ */
  /* Permisos e identidad                                             */
  /* ================================================================ */

  isOwner(m) {
    if (m.fromMe) return true;
    return [m.sender, m.senderAlt].map(userPart).some((id) => id && this.config.owners.includes(id));
  }

  sameUser(m, entry) {
    const mine = new Set([m.sender, m.senderAlt].map(userPart).filter(Boolean));
    return [entry.creator, entry.creatorAlt].map(userPart).some((id) => id && mine.has(id));
  }

  async groupMetadata(jid) {
    const cached = this.groupCache.get(jid);
    if (cached && Date.now() - cached.at < 5 * 60_000) return cached.meta;
    const meta = await this.sock.groupMetadata(jid);
    this.groupCache.set(jid, { at: Date.now(), meta });
    return meta;
  }

  /** Para la opción `cachedGroupMetadata` de Baileys. */
  cachedGroupMetadata(jid) {
    return this.groupCache.get(jid)?.meta;
  }

  invalidateGroup(jid) {
    this.groupCache.delete(jid);
  }

  async isAdmin(m) {
    if (!m.isGroup) return true;
    try {
      const meta = await this.groupMetadata(m.chat);
      const ids = new Set([m.sender, m.senderAlt].filter(Boolean).map(jidNormalizedUser));
      const p = meta?.participants?.find((x) => [x.id, x.lid, x.phoneNumber, x.jid].filter(Boolean).some((j) => ids.has(jidNormalizedUser(j))));
      return !!p?.admin;
    } catch (err) {
      this.log.warn('No se pudo leer el grupo:', err?.message);
      return false;
    }
  }

  /** ¿Puede este usuario modificar/borrar este sonido? */
  async canManage(m, entry) {
    return this.isOwner(m) || this.sameUser(m, entry) || (m.isGroup && entry.chat === m.chat && (await this.isAdmin(m)));
  }

  /** Paquete/autor para un sticker. `custom` acepta "Paquete|Autor" o solo "Paquete". */
  packFor(m, custom = '') {
    const who = m.pushName || userPart(m.senderAlt || m.sender) || 'Anónimo';
    let packName = this.config.packName;
    let publisher = this.config.packAuthor;
    const text = String(custom || '').trim();
    if (text) {
      const [a, b] = text.split('|').map((s) => s.trim());
      if (b !== undefined) {
        packName = a || packName;
        publisher = b || publisher;
      } else {
        packName = a;
      }
    }
    return { packName: packName.replaceAll('{name}', who), publisher: publisher.replaceAll('{name}', who) };
  }

  autoPlayEnabled(chat) {
    return this.store.chat(chat).autoplay ?? this.config.autoPlayDefault;
  }

  download(media) {
    return this.downloader(media, { maxBytes: this.config.maxDownloadMB * 1024 * 1024 });
  }

  /* ================================================================ */
  /* Stickers sonoros                                                 */
  /* ================================================================ */

  pendingKey(m) {
    return `${m.chat}|${m.sender}`;
  }

  startPending(m, data) {
    const key = this.pendingKey(m);
    this.clearPending(key);
    const timer = setTimeout(() => {
      if (this.pending.get(key)?.timer !== timer) return;
      this.pending.delete(key);
      this.safe(() => this.reply(m, `⌛ Se agotó el tiempo del sticker sonoro. Usa *${this.prefix}sa* de nuevo cuando quieras.`));
    }, this.config.pendingTimeoutSec * 1000);
    timer.unref?.();
    this.pending.set(key, { ...data, timer });
  }

  clearPending(key) {
    const p = this.pending.get(key);
    if (!p) return false;
    clearTimeout(p.timer);
    this.pending.delete(key);
    return true;
  }

  async #continuePending(m) {
    const key = this.pendingKey(m);
    const p = this.pending.get(key);
    if (!p || !m.media) return false;
    const media = m.media;
    try {
      if (p.need === 'audio' && (isSound(media) || media.kind === 'video')) {
        await this.react(m, '⏳');
        const buffer = await this.download(media);
        if (media.kind === 'video' && !(await this.media.hasAudioTrack(buffer))) {
          throw new UserError('Ese vídeo no tiene sonido 🔇 Envía otro audio (o *.cancelar*).');
        }
        this.clearPending(key);
        await this.createSonoro(m, { visual: p.visual, audio: { media, buffer }, name: p.name, mode: p.mode });
        return true;
      }
      if (p.need === 'visual' && isVisual(media)) {
        await this.react(m, '⏳');
        const visual = { media, buffer: await this.download(media) };
        this.clearPending(key);
        await this.createSonoro(m, { visual, audio: p.audio, name: p.name, mode: p.mode });
        return true;
      }
    } catch (err) {
      await this.fail(m, err);
      return true;
    }
    return false;
  }

  /**
   * Crea (o vincula) un sticker sonoro.
   *  visual: { media, buffer }  — imagen/GIF/vídeo/sticker
   *  audio:  { media, buffer }  — audio, nota de voz o vídeo con sonido
   */
  async createSonoro(m, { visual, audio, name = null, mode = 'contain' }) {
    const cfg = this.config;
    await this.react(m, '⏳');
    const linkExisting = visual.media.kind === 'sticker' && !!visual.media.fileSha256 && mode === 'contain';

    if (linkExisting) {
      const existing = this.store.sound(visual.media.fileSha256);
      if (existing && !(await this.canManage(m, existing))) {
        throw new UserError('Ese sticker ya tiene un sonido de otra persona. Solo quien lo creó, un admin o el dueño del bot puede cambiarlo.');
      }
    }

    const voice = await this.cpu(() =>
      this.media.toVoiceNote(audio.buffer, { maxSeconds: cfg.maxAudioSeconds, normalize: cfg.normalizeAudio, trimSilence: cfg.trimSilence })
    );

    let sha;
    let webp = null;
    let quoted = m.msg;
    let cut = false;
    if (linkExisting) {
      // Vinculamos el sticker tal cual: el que ya tienes en favoritos pasa a sonar.
      sha = visual.media.fileSha256;
      webp = visual.buffer || null;
    } else {
      const st = await this.cpu(() =>
        this.media.createSticker(visual.buffer, { mode, maxSeconds: cfg.maxStickerSeconds, ...this.packFor(m), emojis: ['🔊'] })
      );
      webp = st.webp;
      cut = !!st.cut;
      sha = sha256b64(webp);
      quoted = (await this.sendSticker(m, webp, st.animated)) || m.msg;
      this.store.bump('stickers');
    }

    await this.store.saveSound(sha, { ...voice, name, creator: m.sender, creatorAlt: m.senderAlt, chat: m.chat, webp });
    await this.sendVoice(m, voice, quoted);
    await this.react(m, '✅');

    const notes = [];
    if (cut) notes.push(`✂️ El vídeo se recortó a ${cfg.maxStickerSeconds}s (límite de WhatsApp).`);
    if (voice.cut) notes.push(`✂️ El audio se recortó a ${cfg.maxAudioSeconds}s.`);
    if (!this.autoPlayEnabled(m.chat)) notes.push(`ℹ️ La reproducción automática está apagada aquí (*${this.prefix}autoaudio on*).`);
    await this.reply(
      m,
      [
        `🔊 *¡Sticker sonoro listo!*${name ? ` — _${name}_` : ''} (${voice.seconds}s)`,
        linkExisting ? 'Vinculé el audio a ese sticker.' : '',
        `Guárdalo en ⭐ favoritos: cada vez que alguien lo envíe en un chat donde esté el bot, sonará solo.`,
        ...notes
      ]
        .filter(Boolean)
        .join('\n')
    );
    return sha;
  }

  async #autoPlay(m) {
    const sha = m.media.fileSha256;
    const entry = sha && this.store.sound(sha);
    if (!entry || !this.autoPlayEnabled(m.chat)) return;
    if (!this.cooldowns.take(`play:${m.chat}`, this.config.playCooldownSec)) return;
    try {
      const voice = await this.store.readSoundAudio(entry);
      await this.sendVoice(m, voice, m.msg);
      this.store.markPlayed(sha);
    } catch (err) {
      if (err?.code === 'ENOENT') {
        this.log.warn('Audio perdido en disco, se elimina el vínculo:', entry.file);
        await this.store.removeSound(sha);
      } else {
        this.log.warn('No se pudo reproducir un sticker sonoro:', err?.message || err);
      }
    }
  }
}
