#!/usr/bin/env node
/**
 * Punto de entrada: conecta con WhatsApp (QR o código de emparejamiento),
 * se reconecta solo y pasa cada mensaje nuevo al bot.
 */
import makeWASocket, {
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion,
  Browsers,
  makeCacheableSignalKeyStore
} from '@whiskeysockets/baileys';
import pino from 'pino';
import qrcode from 'qrcode-terminal';
import { rm, chmod } from 'node:fs/promises';
import { loadEnvAndConfig } from './config.js';
import { createLogger } from './lib/logger.js';
import { Store } from './lib/store.js';
import { setFfmpegPath, checkFfmpeg } from './lib/ffmpeg.js';
import { setAnimatedEncoder } from './lib/media.js';
import { Bot } from './bot/bot.js';

const config = loadEnvAndConfig();
const log = createLogger(config.logLevel);
const baileysLogger = pino({ level: config.baileysLogLevel });

process.on('unhandledRejection', (err) => log.error('Promesa rechazada sin manejar:', err?.stack || err));

async function main() {
  if (config.ffmpegPath) setFfmpegPath(config.ffmpegPath);
  const ff = await checkFfmpeg();
  if (!ff.ok) {
    log.error(`ffmpeg no está disponible o le faltan codificadores: ${ff.missing.join(', ')}. ${ff.error || ''}`);
    log.error('Instálalo (Ubuntu/Debian: sudo apt install ffmpeg · Termux: pkg install ffmpeg · Windows: winget install ffmpeg) o define FFMPEG_PATH.');
    process.exit(1);
  }
  setAnimatedEncoder(ff.animatedEncoder);

  const store = await Store.open(config.dataDir);
  const bot = new Bot({ config, store, logger: log });

  log.info(`🤖 ${config.botName} · prefijos: ${config.prefixes.join(' ')} · trabajos simultáneos: ${config.maxJobs}`);
  if (!config.owners.length) log.warn('OWNER_NUMBERS está vacío: solo el propio número del bot tendrá permisos de dueño.');

  let sock = null;
  let retries = 0;
  let stopping = false;

  // Programa una (re)conexión; si falla al montar el socket, vuelve a intentarlo.
  const reconnect = (delayMs = 0) => {
    if (stopping) return;
    setTimeout(() => {
      connect().catch((err) => {
        log.error('No se pudo iniciar la conexión:', err?.message || err);
        reconnect(10_000);
      });
    }, delayMs);
  };

  const connect = async () => {
    const { state, saveCreds } = await useMultiFileAuthState(config.authDir);
    // La carpeta de sesión da acceso total a la cuenta: solo el usuario actual puede leerla.
    await chmod(config.authDir, 0o700).catch(() => {});
    let version;
    if (config.fetchWaVersion) {
      try {
        ({ version } = await fetchLatestBaileysVersion());
      } catch {
        /* sin red hacia GitHub: Baileys usa su versión integrada */
      }
    }

    sock = makeWASocket({
      ...(version ? { version } : {}),
      logger: baileysLogger,
      auth: { creds: state.creds, keys: makeCacheableSignalKeyStore(state.keys, baileysLogger) },
      browser: Browsers.ubuntu('Chrome'),
      markOnlineOnConnect: false,
      syncFullHistory: false,
      generateHighQualityLinkPreview: false,
      getMessage: async (key) => bot.getMessage(key),
      cachedGroupMetadata: async (jid) => bot.cachedGroupMetadata(jid)
    });
    bot.attach(sock);
    const current = sock;
    let pairingRequested = false;

    current.ev.on('creds.update', saveCreds);

    current.ev.on('connection.update', async ({ connection, lastDisconnect, qr }) => {
      if (qr && !current.authState.creds.registered) {
        if (config.pairingNumber) {
          if (!pairingRequested) {
            pairingRequested = true;
            try {
              const code = await current.requestPairingCode(config.pairingNumber);
              const pretty = code?.match(/.{1,4}/g)?.join('-') || code;
              log.info(`🔑 Código de vinculación para +${config.pairingNumber}: \x1b[1m${pretty}\x1b[0m`);
              log.info('   WhatsApp → Dispositivos vinculados → Vincular dispositivo → "Vincular con número de teléfono".');
            } catch (err) {
              pairingRequested = false;
              log.error('No se pudo pedir el código de vinculación:', err?.message || err);
            }
          }
        } else {
          log.info('📱 Escanea este QR en WhatsApp → Dispositivos vinculados → Vincular dispositivo:');
          qrcode.generate(qr, { small: true });
        }
      }

      if (connection === 'open') {
        retries = 0;
        log.info(`✅ Conectado como ${current.user?.name || ''} (${current.user?.id?.split(':')[0]}). Escribe ${config.prefixes[0]}menu en cualquier chat.`);
      }

      if (connection === 'close') {
        if (stopping || current !== sock) return;
        const code = lastDisconnect?.error?.output?.statusCode;
        const reason = lastDisconnect?.error?.message || 'desconocido';
        if (code === DisconnectReason.loggedOut) {
          log.warn('🔒 La sesión se cerró desde el teléfono. Borro las credenciales: vuelve a vincular el bot.');
          await rm(config.authDir, { recursive: true, force: true });
          reconnect(1500);
          return;
        }
        if (code === DisconnectReason.connectionReplaced) {
          log.error('⚠️ Se abrió otra sesión con estas mismas credenciales (¿el bot corre dos veces?). Me detengo para no pelear por la conexión.');
          await shutdown(1);
          return;
        }
        if (code === DisconnectReason.forbidden) {
          log.error('⛔ WhatsApp rechazó la conexión (403). Puede que el número esté bloqueado o restringido.');
          await shutdown(1);
          return;
        }
        if (code === DisconnectReason.restartRequired) {
          log.info('🔄 Vinculado. Reiniciando la conexión…');
          reconnect(0);
          return;
        }
        retries++;
        const wait = Math.min(60_000, 1000 * 2 ** Math.min(retries, 6));
        log.warn(`Conexión cerrada (${code ?? '?'}: ${reason}). Reintento en ${Math.round(wait / 1000)}s…`);
        if (code === DisconnectReason.badSession && retries > 5) {
          log.warn(`La sesión parece dañada. Si sigue fallando, borra la carpeta "${config.authDir}" y vuelve a vincular.`);
        }
        reconnect(wait);
      }
    });

    current.ev.on('messages.upsert', ({ messages, type }) => {
      if (type !== 'notify') return; // ignoramos historial/sincronización
      for (const msg of messages) bot.handle(msg);
    });

    current.ev.on('groups.update', (updates) => updates.forEach((u) => u.id && bot.invalidateGroup(u.id)));
    current.ev.on('group-participants.update', ({ id }) => bot.invalidateGroup(id));
  };

  const shutdown = async (code = 0) => {
    if (stopping) return;
    stopping = true;
    log.info('Guardando y saliendo…');
    try {
      await store.flush();
    } catch (err) {
      log.error('No se pudo guardar la base de datos:', err?.message);
    }
    try {
      sock?.end?.(undefined);
    } catch {
      /* ya cerrado */
    }
    process.exit(code);
  };
  process.on('SIGINT', () => shutdown(0));
  process.on('SIGTERM', () => shutdown(0));

  await connect();
}

main().catch((err) => {
  log.error('Error fatal:', err?.stack || err);
  process.exit(1);
});
