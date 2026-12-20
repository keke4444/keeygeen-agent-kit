#!/usr/bin/env node
/**
 * Create a separate bundle containing only compiled DSH payload assets,
 * the integrity manifest and the integrity notes.
 *
 * Usage:
 *   node payload-src/pack-compiled.mjs [--out <directory>]
 */
import fs from 'node:fs';
import path from 'node:path';
import { PLUGIN_ROOT, MANIFEST_FILE, verifyCompiledAssets } from './verify-compiled.mjs';

function argValue(name) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : null;
}

const outDir = path.resolve(argValue('--out') || path.join(PLUGIN_ROOT, 'dist', 'dsh-webshell-mgr-compiled'));
const check = verifyCompiledAssets();
if (!check.ok) {
  console.error('refusing to pack: compiled asset verification failed');
  for (const error of check.errors) console.error(`  - ${error}`);
  process.exit(1);
}
const manifest = JSON.parse(fs.readFileSync(MANIFEST_FILE, 'utf8'));
fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });
for (const asset of manifest.assets) {
  const src = path.join(PLUGIN_ROOT, asset.path);
  const dest = path.join(outDir, asset.path);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
}
fs.copyFileSync(MANIFEST_FILE, path.join(outDir, 'compiled-assets.manifest.json'));
const notes = path.join(PLUGIN_ROOT, 'COMPILED_ASSETS.md');
if (fs.existsSync(notes)) fs.copyFileSync(notes, path.join(outDir, 'COMPILED_ASSETS.md'));
fs.writeFileSync(path.join(outDir, 'BUNDLE.json'), JSON.stringify({
  schema: 1,
  plugin: manifest.plugin,
  version: manifest.version,
  generatedAt: new Date().toISOString(),
  assetCount: manifest.assets.length,
  manifest: 'compiled-assets.manifest.json',
}, null, 2) + '\n', 'utf8');
console.log(`packed ${manifest.assets.length} compiled assets into ${outDir}`);
