// The recipe contract as of 6 Sep 2026: modules, post, mix, links, locked slots and control tips
// all survive a round trip, and every registry id has an accessor.
import test from 'node:test';
import assert from 'node:assert/strict';
import { canonicalize, parsePatch, serializePatch, defaultPatch } from '../lib/recipe.js';
import { allParams, findParam, resolveValue } from '../lib/params.js';
import { validatePatch } from '../lib/validate.js';
import { buildPatchSchema } from '../lib/schema.js';

test('every registry id has an accessor, and there are 188 of them', () => {
  assert.equal(allParams().length, 188);
});

test('modules, post, mix, links, locked slots and tips round-trip through canonicalize', () => {
  const input = {
    name: 'Ducked Pad',
    family: 'pad',
    modules: {
      fuzz: { on: true, amount: 2.2, bite: 0.1 },
      crush: { on: true, bits: 6, rate: 3 },
      flange: { on: true, amount: 0.7, rate_hz: 0.25 },
      phaser: { on: false, amount: 0.4 },
      octave: { on: true, dir: 1, mix: 0.3 },
      br108: { on: true, channel: 4, colour: 150, mid_idx: 3 },
    },
    post: { on: true },
    mix: { gain_db: -3, pan: 0.25, limit_db: -6 },
    links: [{ source: 'sidechain', target: 'amp', depth: -0.5 }, { source: 'lfo1', target: 'filter.cutoff', depth: 0.2, on: false }],
    slots: [
      { kind: 'macro', ref: 'bright', label: 'BRIGHT', locked: true },
      { kind: 'fx', ref: 'fx.fuzz' },
      { param: 'filter.res', label: 'RES' },
    ],
    controls: [{ id: 'bright', label: 'BRIGHT', min: -3, max: 1, default: 0, tip: 'Opens the filter.', maps: [{ target: 'filter.cutoff_oct', scale: 1 }] }],
  };
  const out = canonicalize(input) as any;
  assert.deepEqual(out.post, { on: true });
  assert.deepEqual(out.mix, { gain_db: -3, pan: 0.25, limit_db: -6 });
  assert.equal(out.modules.fuzz.on, true);
  assert.equal(out.modules.fuzz.amount, 2.2);
  assert.equal(out.modules.crush.bits, 6);
  assert.equal(out.modules.flange.rate_hz, 0.25);
  assert.equal(out.modules.octave.dir, 1);
  assert.equal(out.modules.br108.channel, 4);
  assert.equal(out.modules.br108.mid_idx, 3);
  assert.equal(out.links.length, 2);
  assert.equal(out.links[0].depth, -0.5);
  assert.equal(out.links[0].on, true);
  assert.equal(out.links[1].on, false);
  assert.deepEqual(out.slots[0], { kind: 'macro', ref: 'bright', label: 'BRIGHT', locked: true });
  assert.deepEqual(out.slots[1], { kind: 'fx', ref: 'fx.fuzz', label: '' });
  assert.deepEqual(out.slots[2], { kind: 'param', ref: 'filter.res', label: 'RES', param: 'filter.res' });
  assert.equal(out.controls[0].tip, 'Opens the filter.');
  // and again: a second pass changes nothing
  assert.deepEqual(canonicalize(out), out);
});

test('a patch with nothing extra serialises the modules block off, as the plugin does', () => {
  const out = serializePatch(defaultPatch()) as any;
  assert.equal(out.modules.fuzz.on, false);
  assert.equal(out.modules.flange.amount, 0.5);
  assert.deepEqual(out.post, { on: false });
  assert.deepEqual(out.links, []);
  assert.equal(out.controls.length, 0);
});

test('fx.octave.mix is one two-sided dial: left an octave down, right an octave up', () => {
  const p = parsePatch({});
  const d = findParam('fx.octave.mix')!;
  d.set(p, resolveValue(d, -0.6));
  assert.equal(p.modules.octave.dir, 0);
  assert.ok(Math.abs(p.modules.octave.mix - 0.6) < 1e-9);
  assert.ok(Math.abs(d.get(p) + 0.6) < 1e-9);
  d.set(p, resolveValue(d, 0.25));
  assert.equal(p.modules.octave.dir, 1);
  assert.ok(Math.abs(d.get(p) - 0.25) < 1e-9);
});

test('fx.br108.channel counts 1..20 on the registry and 0..19 in the recipe', () => {
  const p = parsePatch({});
  const d = findParam('fx.br108.channel')!;
  d.set(p, resolveValue(d, 20));
  assert.equal(p.modules.br108.channel, 19);
  assert.equal(d.get(p), 20);
});

test('validate_patch knows the new blocks', () => {
  assert.equal(validatePatch({ modules: { crush: { on: true, bits: 6 } }, post: { on: true }, mix: { gain_db: -3 } }).valid, true);
  const bad = validatePatch({ modules: { crush: { bits: 99 } }, mix: { limit_db: 3 }, links: [{ source: 'nope', target: 'amp' }], slots: [{ kind: 'fx', ref: 'fx.nothing' }] });
  assert.equal(bad.valid, false);
  // out-of-range numbers are warnings now; they do not make a patch invalid
  assert.ok(bad.warnings.some((e) => e.includes('modules.crush.bits')));
  assert.ok(bad.warnings.some((e) => e.includes('mix.limit_db')));
  assert.ok(bad.errors.some((e) => e.includes('links[0].source')));
  assert.ok(bad.errors.some((e) => e.includes('slots[0].ref')));
  assert.equal(validatePatch({ links: [{ source: 'macro:bright', target: 'filter.cutoff', depth: 0.5 }] }).valid, true);
});

test('the schema documents modules, post, mix, links, tips and slot kinds', () => {
  const s = buildPatchSchema() as any;
  for (const k of ['modules', 'post', 'mix', 'links']) assert.ok(s.properties[k], `schema lacks ${k}`);
  assert.ok(s.properties.modules.properties.phaser);
  assert.ok(s.properties.controls.items.properties.tip);
  assert.deepEqual(s.properties.slots.items.properties.kind.enum, ['param', 'macro', 'mod', 'ir', 'fx']);
});
