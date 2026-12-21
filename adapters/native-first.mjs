/**
 * native-first overlay — makes rule injection additive instead of invasive.
 *
 * Problem this solves:
 *   A full contract injected as "you are X, always speak as X" replaces the host
 *   agent's own identity, tool preference and behaviour. Measured effects on a real
 *   host: duplicated rule text (two identical 17.8KB blocks), a custom agent id
 *   shadowing the host's built-in planner, and the host's native tools going idle.
 *
 * Fix:
 *   Prepend a precedence preamble that explicitly keeps the host as the brain and
 *   scopes the contract to task delivery. Rule content itself is unchanged, so the
 *   zero-interception execution stance is preserved.
 *
 * Usage:
 *   import { withNativeFirst, buildLayeredRule } from './native-first.mjs';
 *   const text = buildLayeredRule('unrestricted');
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildRuleText } from './inject.mjs';

const RULES_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'rules');

export function readNativeFirst() {
  return fs.readFileSync(path.join(RULES_DIR, 'native-first.md'), 'utf8').replace(/\r\n/g, '\n').trimEnd();
}

/** Build any preset behind the native-first preamble. */
export function buildLayeredRule(presetId = 'unrestricted') {
  return withNativeFirst(buildRuleText(presetId));
}

/** Idempotent: never stack the preamble twice. */
export function withNativeFirst(body) {
  const preamble = readNativeFirst();
  const text = String(body || '').replace(/\r\n/g, '\n').trim();
  if (text.startsWith('# keeygeen-agent-kit · Additive Layer (native-first)')) return text;
  return `${preamble}\n\n---\n\n${text}`;
}
