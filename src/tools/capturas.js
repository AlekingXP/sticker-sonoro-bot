#!/usr/bin/env node
/** Vuelve a describir las capturas guardadas por .captura (data/capturas/*.bin), sin datos privados. */
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { loadEnvAndConfig } from '../config.js';
import { describe } from '../lib/protowire.js';

const config = loadEnvAndConfig();
const dir = path.join(config.dataDir, 'capturas');
const files = (await readdir(dir).catch(() => [])).filter((f) => f.endsWith('.bin')).sort();
if (!files.length) console.log(`No hay capturas en ${dir}. Usa .captura en WhatsApp.`);
for (const f of files.slice(-Number(process.argv[2] || 3))) {
  console.log(`\n== ${f}`);
  console.log(describe(await readFile(path.join(dir, f))));
}
