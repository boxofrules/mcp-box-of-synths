#!/usr/bin/env node
// Parses Box Of Synths' Source/SynthParams.h (the ParamRegistry constructor) into
// data/params.generated.json, so the MCP server's list_params tool never drifts from
// the plugin's real parameter vocabulary.
//
// SynthParams.h isn't data, it's a C++ constructor that *builds* the registry with
// three small `for` loops (OSC 1-3, the two envelopes, LFO 1-2) plus a run of
// one-off add() calls. Rather than a generic C++ parser, this script understands
// those specific shapes: it locates each loop by its header, and for each add({...})
// call inside it, re-evaluates the loop's local string bindings (n/grp/pre) for every
// iteration -- which is exactly what the C++ constructor does at runtime. If a future
// SynthParams.h adds a genuinely new loop shape, this script needs a matching update;
// value-only changes (labels, ranges, defaults, groups, new one-off add() calls)
// regenerate automatically.
//
// Usage: node scripts/extract-params.mjs
// Env:   BOSYN_SOURCE_DIR - path to the inst-box-of-synths checkout
//        (default: ../../inst-box-of-synths, i.e. a sibling of this repo)
//
// HAND-ADDED EXCEPTION (10 Sep 2026): `analogue.voice` and `analogue.amount` in
// data/params.generated.json are HAND-ADDED -- the field doesn't exist in the
// plugin's SynthParams.h yet. Running this script regenerates the file from the
// plugin source and will silently drop them; re-add them after regenerating
// until the plugin repo implements the field for real.

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const SOURCE_DIR =
  process.env.BOSYN_SOURCE_DIR ?? path.resolve(REPO_ROOT, '..', 'inst-box-of-synths');
const SRC_FILE = path.join(SOURCE_DIR, 'Source', 'SynthParams.h');
const OUT_FILE = path.join(REPO_ROOT, 'data', 'params.generated.json');

const src = readFileSync(SRC_FILE, 'utf8');

// ---------------------------------------------------------------- small C++-ish parsers

/** Find the balanced `{...}` starting at `openIdx` (which must be a '{'). Skips over
 *  double-quoted string contents so braces inside strings/comments-with-quotes don't
 *  confuse the depth count (none of this file's strings contain braces, but this is
 *  cheap insurance). Returns { text, end } where end is the index of the closing '}'. */
function matchBraces(text, openIdx) {
  let depth = 0;
  for (let i = openIdx; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      i++;
      while (i < text.length && text[i] !== '"') {
        if (text[i] === '\\') i++;
        i++;
      }
      continue;
    }
    if (c === '{') depth++;
    else if (c === '}') {
      depth--;
      if (depth === 0) return { text: text.slice(openIdx, i + 1), end: i };
    }
  }
  throw new Error(`unbalanced braces starting at ${openIdx}`);
}

/** Split a comma-separated argument list at depth 0, respecting nested {}/[]/() and
 *  double-quoted strings. */
function splitTopLevel(text) {
  const parts = [];
  let depth = 0;
  let cur = '';
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      cur += c;
      i++;
      while (i < text.length && text[i] !== '"') {
        cur += text[i];
        if (text[i] === '\\') {
          i++;
          cur += text[i];
        }
        i++;
      }
      cur += text[i];
      continue;
    }
    if ('{[('.includes(c)) depth++;
    if ('}])'.includes(c)) depth--;
    if (c === ',' && depth === 0) {
      parts.push(cur.trim());
      cur = '';
      continue;
    }
    cur += c;
  }
  if (cur.trim().length) parts.push(cur.trim());
  return parts;
}

/** Evaluate a C++ string-literal-and-identifier `+` concatenation, e.g. `"osc" + n +
 *  ".wave"`, against a context of already-bound identifiers (loop variables). A bare
 *  literal like `"SUB"` is also handled (single part). */
function evalStringExpr(expr, ctx) {
  const parts = [];
  let depth = 0;
  let cur = '';
  for (let i = 0; i < expr.length; i++) {
    const c = expr[i];
    if (c === '"') {
      cur += c;
      i++;
      while (i < expr.length && expr[i] !== '"') {
        cur += expr[i];
        if (expr[i] === '\\') {
          i++;
          cur += expr[i];
        }
        i++;
      }
      cur += expr[i];
      continue;
    }
    if ('{[('.includes(c)) depth++;
    if ('}])'.includes(c)) depth--;
    if (c === '+' && depth === 0) {
      parts.push(cur.trim());
      cur = '';
      continue;
    }
    cur += c;
  }
  if (cur.trim().length) parts.push(cur.trim());
  return parts
    .map((p) => {
      if (p.startsWith('"')) return JSON.parse(p);
      if (p in ctx) return ctx[p];
      throw new Error(`unresolved identifier "${p}" in expression: ${expr}`);
    })
    .join('');
}

function parseNum(field) {
  const n = Number.parseFloat(field.trim().replace(/f$/, ''));
  if (Number.isNaN(n)) throw new Error(`not a number: ${field}`);
  return n;
}

function evalChoices(field, arrayMap) {
  const t = field.trim();
  if (t === '{}') return [];
  if (t.startsWith('{')) return [...t.matchAll(/"([^"]*)"/g)].map((m) => m[1]);
  if (t in arrayMap) return arrayMap[t];
  throw new Error(`unresolved choices expression: ${t}`);
}

// ---------------------------------------------------------------- 1. named StringArrays
// const juce::StringArray waves { "SAW", "SQUARE", ... };
const arrayMap = {};
for (const m of src.matchAll(/const juce::StringArray (\w+)\s*\{([^}]*)\}\s*;/g)) {
  arrayMap[m[1]] = [...m[2].matchAll(/"([^"]*)"/g)].map((x) => x[1]);
}

// ---------------------------------------------------------------- 2. the envs[] table
// const EnvT envs[] { { "amp_env", "AMP ENV" }, { "filter_env", "FILTER ENV" } };
const envsMatch = src.match(/const EnvT envs\[\]\s*\{([\s\S]*?)\}\s*;/);
if (!envsMatch) throw new Error('could not find `const EnvT envs[]` table');
const envPairs = [...envsMatch[1].matchAll(/\{\s*"([^"]*)"\s*,\s*"([^"]*)"\s*\}/g)].map((m) => [
  m[1],
  m[2],
]);
if (envPairs.length !== 2) throw new Error(`expected 2 envs[] entries, found ${envPairs.length}`);

// ---------------------------------------------------------------- 3. all add({...}) call sites
function findAllAddCalls(text) {
  const calls = [];
  for (const m of text.matchAll(/add\s*\(\{/g)) {
    const braceIdx = m.index + m[0].length - 1;
    const { text: blockText, end } = matchBraces(text, braceIdx);
    calls.push({ start: m.index, end, inner: blockText.slice(1, -1) });
  }
  return calls;
}
const allCalls = findAllAddCalls(src);

// ---------------------------------------------------------------- 4. the three loop bodies
function findLoop(headerRe) {
  const hm = headerRe.exec(src);
  if (!hm) throw new Error(`loop header not found: ${headerRe}`);
  const braceStart = src.indexOf('{', hm.index + hm[0].length);
  const { end } = matchBraces(src, braceStart);
  return { count: Number(hm[1]), start: hm.index, bodyStart: braceStart, bodyEnd: end };
}
const oscLoop = findLoop(/for \(int i = 0; i < (3); \+\+i\)/);
const lfoLoop = findLoop(/for \(int i = 0; i < (2); \+\+i\)/);
const envLoop = findLoop(/for \(int e = 0; e < (2); \+\+e\)/);

function callsWithin(loop) {
  return allCalls
    .filter((c) => c.start > loop.bodyStart && c.end < loop.bodyEnd)
    .sort((a, b) => a.start - b.start);
}
const oscCalls = callsWithin(oscLoop);
const lfoCalls = callsWithin(lfoLoop);
const envCalls = callsWithin(envLoop);
const loopCallStarts = new Set([...oscCalls, ...lfoCalls, ...envCalls].map((c) => c.start));
const topLevelCalls = allCalls.filter((c) => !loopCallStarts.has(c.start));

if (oscCalls.length !== 12) throw new Error(`expected 12 add() calls in the OSC loop (7 subtractive + 5 FM, 6 Sep), found ${oscCalls.length}`);
if (lfoCalls.length !== 5) throw new Error(`expected 5 add() calls in the LFO loop, found ${lfoCalls.length}`);
if (envCalls.length !== 4) throw new Error(`expected 4 add() calls in the ENV loop, found ${envCalls.length}`);

// ---------------------------------------------------------------- 5. parse one add({...}) block
function parseAddCall(inner, ctx) {
  const fields = splitTopLevel(inner);
  if (fields.length < 10) throw new Error(`add() call has too few fields: ${inner.slice(0, 80)}`);
  const [idF, labelF, groupF, unitF, kindF, minF, maxF, defF, skewF, choicesF] = fields;
  const id = evalStringExpr(idF, ctx);
  const label = evalStringExpr(labelF, ctx);
  const group = evalStringExpr(groupF, ctx);
  const unit = evalStringExpr(unitF, ctx);
  const kind = kindF.trim().replace(/^K::/, '').toLowerCase();
  const min = parseNum(minF);
  const max = parseNum(maxF);
  const def = parseNum(defF);
  const skew = parseNum(skewF);
  const choices = evalChoices(choicesF, arrayMap);

  const out = { id, label, group, kind, min, max, default: def };
  if (unit) out.unit = unit;
  if (skew !== 1) out.skew = skew;
  if (choices.length) out.choices = choices;
  return out;
}

// ---------------------------------------------------------------- 6. expand in source order
const units = [
  { start: oscLoop.start, count: oscLoop.count, calls: oscCalls, ctxFn: (i) => ({ n: String(i + 1), grp: `OSC ${i + 1}` }) },
  { start: envLoop.start, count: envLoop.count, calls: envCalls, ctxFn: (i) => ({ pre: envPairs[i][0], grp: envPairs[i][1] }) },
  { start: lfoLoop.start, count: lfoLoop.count, calls: lfoCalls, ctxFn: (i) => ({ n: String(i + 1), grp: `LFO ${i + 1}` }) },
  ...topLevelCalls.map((c) => ({ start: c.start, count: 1, calls: [c], ctxFn: () => ({}) })),
].sort((a, b) => a.start - b.start);

const params = [];
for (const u of units) {
  for (let i = 0; i < u.count; i++) {
    const ctx = u.ctxFn(i);
    for (const call of u.calls) params.push(parseAddCall(call.inner, ctx));
  }
}

const expected = 12 * 3 + 4 * 2 + 5 * 2 + topLevelCalls.length;
if (params.length !== expected) {
  throw new Error(`expected ${expected} expanded params, produced ${params.length}`);
}

// ---------------------------------------------------------------- 7. write output
mkdirSync(path.dirname(OUT_FILE), { recursive: true });
const out = {
  $generatedBy: 'scripts/extract-params.mjs',
  $source: 'inst-box-of-synths/Source/SynthParams.h (bos_synth::ParamRegistry)',
  generatedAt: new Date().toISOString(),
  count: params.length,
  params,
};
writeFileSync(OUT_FILE, JSON.stringify(out, null, 2) + '\n');
console.log(`wrote ${params.length} params to ${path.relative(REPO_ROOT, OUT_FILE)}`);
