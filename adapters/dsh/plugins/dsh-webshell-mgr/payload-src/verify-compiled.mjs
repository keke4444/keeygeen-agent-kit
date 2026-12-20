#!/usr/bin/env node
/**
 * Verify or regenerate the integrity manifest for compiled DSH payload assets.
 *
 * Usage:
 *   node payload-src/verify-compiled.mjs           # verify manifest + embedded JS
 *   node payload-src/verify-compiled.mjs --write   # regenerate manifest from assets
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const PLUGIN_ROOT = path.resolve(HERE, '..');
export const MANIFEST_FILE = path.join(PLUGIN_ROOT, 'compiled-assets.manifest.json');
const ASSET_DIRS = ['assets/payloads-aspx', 'assets/payloads-java'];
const EXTENSIONS = new Set(['.dll', '.class']);
const EMBEDDED = [
  { js: 'lib/protocol/payloads-aspx.js', dir: 'assets/payloads-aspx', ext: '.dll' },
  { js: 'lib/protocol/payloads-java.js', dir: 'assets/payloads-java', ext: '.class' },
];

function sha256(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(file, out);
    else if (EXTENSIONS.has(path.extname(entry.name).toLowerCase())) out.push(file);
  }
  return out;
}

export function collectCompiledAssets(root = PLUGIN_ROOT) {
  const assets = [];
  for (const relDir of ASSET_DIRS) {
    for (const file of walk(path.join(root, relDir))) {
      const bytes = fs.readFileSync(file);
      assets.push({
        path: path.relative(root, file).replace(/\\/g, '/'),
        sha256: sha256(bytes),
        bytes: bytes.length,
      });
    }
  }
  return assets.sort((a, b) => a.path.localeCompare(b.path));
}

export function buildManifest(root = PLUGIN_ROOT) {
  return {
    schema: 1,
    plugin: '@dsh-external/dsh-webshell-mgr',
    version: '1.0.0',
    generatedBy: 'payload-src/verify-compiled.mjs --write',
    assets: collectCompiledAssets(root),
  };
}

export function writeManifest(root = PLUGIN_ROOT, manifestFile = MANIFEST_FILE) {
  const manifest = buildManifest(root);
  fs.writeFileSync(manifestFile, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  return manifest;
}

export function verifyCompiledAssets(root = PLUGIN_ROOT, manifestFile = MANIFEST_FILE) {
  const errors = [];
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
  } catch (error) {
    return { ok: false, errors: [`cannot read manifest: ${error.message}`], assets: [] };
  }
  const listed = Array.isArray(manifest.assets) ? manifest.assets : [];
  if (!listed.length) errors.push('manifest has no assets');
  const actual = collectCompiledAssets(root);
  const actualByPath = new Map(actual.map((asset) => [asset.path, asset]));
  for (const entry of listed) {
    const current = actualByPath.get(entry.path);
    if (!current) { errors.push(`missing asset: ${entry.path}`); continue; }
    if (current.sha256 !== entry.sha256) errors.push(`sha256 mismatch: ${entry.path}`);
    if (current.bytes !== entry.bytes) errors.push(`size mismatch: ${entry.path}`);
    actualByPath.delete(entry.path);
  }
  for (const extra of actualByPath.values()) errors.push(`asset not listed in manifest: ${extra.path}`);

  for (const spec of EMBEDDED) {
    const jsFile = path.join(root, spec.js);
    let source;
    try { source = fs.readFileSync(jsFile, 'utf8'); }
    catch (error) { errors.push(`cannot read embedded payload file ${spec.js}: ${error.message}`); continue; }
    const seen = new Set();
    for (const match of source.matchAll(/["']?([A-Za-z0-9_$]+)["']?\s*:\s*"([A-Za-z0-9+/=]+)"/g)) {
      const [, name, encoded] = match;
      const assetPath = path.join(root, spec.dir, `${name}${spec.ext}`);
      if (!fs.existsSync(assetPath)) { errors.push(`embedded ${name} has no matching asset: ${spec.js}`); continue; }
      seen.add(path.basename(assetPath));
      const embedded = Buffer.from(encoded, 'base64');
      const actualBytes = fs.readFileSync(assetPath);
      if (sha256(embedded) !== sha256(actualBytes)) errors.push(`embedded base64 mismatch: ${spec.js} -> ${name}${spec.ext}`);
    }
    for (const asset of actual) {
      if (!asset.path.startsWith(`${spec.dir}/`)) continue;
      const base = path.basename(asset.path);
      if (!seen.has(base)) errors.push(`asset not embedded in ${spec.js}: ${asset.path}`);
    }
  }
  return { ok: errors.length === 0, errors, assets: listed };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.includes('--write')) {
    const manifest = writeManifest();
    console.log(`wrote ${path.relative(process.cwd(), MANIFEST_FILE)} (${manifest.assets.length} assets)`);
  } else {
    const result = verifyCompiledAssets();
    if (!result.ok) {
      console.error(`compiled asset verification failed (${result.errors.length}):`);
      for (const error of result.errors) console.error(`  - ${error}`);
      process.exit(1);
    }
    console.log(`compiled asset verification passed (${result.assets.length} assets)`);
  }
}
