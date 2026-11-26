#!/usr/bin/env node
// Copies inst-box-of-synths/knowledge/synths.json into data/synths.json so this server
// is self-contained at deploy time (the sibling instrument repo won't exist on a
// deployed host). Re-run after the knowledge base changes upstream.
//
// Usage: node scripts/sync-knowledge.mjs
// Env:   BOSYN_SOURCE_DIR - path to the inst-box-of-synths checkout
//        (default: ../../inst-box-of-synths, i.e. a sibling of this repo)

import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const SOURCE_DIR =
  process.env.BOSYN_SOURCE_DIR ?? path.resolve(REPO_ROOT, '..', 'inst-box-of-synths');
const SRC_FILE = path.join(SOURCE_DIR, 'knowledge', 'synths.json');
const OUT_FILE = path.join(REPO_ROOT, 'data', 'synths.json');

const raw = readFileSync(SRC_FILE, 'utf8');
const parsed = JSON.parse(raw); // validate it's real JSON before we commit it
const keys = Object.keys(parsed);
const expected = ['synths', 'iconic', 'source', 'fx', 'drum_machines'];
for (const k of expected) {
  if (!(k in parsed)) throw new Error(`knowledge base is missing expected top-level key "${k}"`);
}

mkdirSync(path.dirname(OUT_FILE), { recursive: true });
writeFileSync(OUT_FILE, raw.endsWith('\n') ? raw : raw + '\n');

// the charts run (one record per distinct synth part of fifty years of singles) and the
// genre archetypes ride along when the plugin has built them; both are optional here
for (const [name, key] of [['charts.json', 'iconic'], ['albums.json', 'iconic'], ['markets.json', 'iconic'], ['artists.json', 'iconic'], ['games.json', 'iconic'], ['genres.json', 'genres'], ['glossary.json', 'glossary'], ['dx7.json', 'glossary']]) {
  const src = path.join(SOURCE_DIR, 'knowledge', name);
  if (!existsSync(src)) continue;
  const text = readFileSync(src, 'utf8');
  const v = JSON.parse(text);
  if (!Array.isArray(v[key])) throw new Error(`${name} has no "${key}" array`);
  writeFileSync(path.join(REPO_ROOT, 'data', name), text.endsWith('\n') ? text : text + '\n');
  console.log(`wrote data/${name} (${v[key].length} ${key})`);
}
console.log(
  `wrote ${path.relative(REPO_ROOT, OUT_FILE)} (${keys.join(', ')}; ` +
    `${parsed.synths.length} synths, ${parsed.iconic.length} iconic, ${parsed.fx.length} fx, ` +
    `${parsed.drum_machines.length} drum_machines)`,
);
