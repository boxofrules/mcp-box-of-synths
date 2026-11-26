// Recipe schema 3 (26 Nov 2026): three LFOs, filter2, pitch_env, tune, the new modules, slot flags,
// carried-through unknown keys, and warnings (not errors) for out-of-range numbers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { canonicalize, parsePatch, serializePatch } from '../lib/recipe.js';
import { validatePatch } from '../lib/validate.js';
import { findParam, resolveValue } from '../lib/params.js';

const rich = () => ({
  name: 'Schema Three',
  designer_note: 'kept by the carry-through',
  oscs: [{ wave: 'rect_sine' }],
  filter2: { on: true, type: 'bp12', cutoff_hz: 700, res: 0.3, key_track: 0.2, routing: 'parallel' },
  pitch_env: { a_ms: 1, d_ms: 80, s: 0, r_ms: 50, amount_semis: 12, dest: 'pitch' },
  transpose: -12,
  modules: { reverb: { on: true, mix: 0.4, size: 0.6, damp: 0.3 } },
  lfos: [
    { shape: 'tri', rate_hz: 1, dest: 'cutoff', amount: 0.2 },
    { shape: 'sine', rate_hz: 2, dest: 'amp', amount: 0.1 },
    { shape: 'nasal', rate_hz: 3, dest: 'morph', amount: 0.5, keytrack: true },
  ],
  links: [{ source: 'lfo3', target: 'filter2.cutoff', depth: 0.4 }],
  slots: [{ kind: 'fx', ref: 'fx.ott', label: 'OTT', bypassed: true, position: 2 }],
});

test('a schema 3 patch (3 lfos, filter2, pitch_env, reverb, lfo3 link, bypassed fx slot) validates with zero errors', () => {
  const r = validatePatch(rich());
  assert.deepEqual(r.errors, []);
  assert.equal(r.valid, true);
});

test('canonicalize keeps every schema 3 block, the unknown key, and stamps schema 3', () => {
  const c = canonicalize(rich()) as any;
  assert.equal(c.schema, 3);
  assert.equal(c.lfos.length, 3);
  assert.equal(c.lfos[2].dest, 'morph');
  assert.equal(c.lfos[2].shape, 'nasal');
  assert.equal(c.lfos[2].keytrack, true);
  assert.equal(c.oscs[0].wave, 'rect_sine');
  assert.equal(c.filter2.cutoff_hz, 700);
  assert.equal(c.filter2.routing, 'parallel');
  assert.equal(c.pitch_env.amount_semis, 12);
  assert.equal(c.transpose, -12);
  assert.equal(c.modules.reverb.on, true);
  assert.equal(c.modules.reverb.mix, 0.4);
  assert.equal(c.slots[0].bypassed, true);
  assert.equal(c.slots[0].position, 2);
  assert.equal(c.designer_note, 'kept by the carry-through');
  assert.equal(c.links[0].source, 'lfo3');
});

test('registry set() lands in the serialised recipe at the schema 3 paths', () => {
  const internal = parsePatch({});
  const put = (id: string, value: unknown) => {
    const def = findParam(id);
    assert.ok(def, `${id} is not in the registry`);
    def.set(internal, resolveValue(def, value));
  };
  put('filter2.cutoff_hz', 900);
  put('lfo3.rate_hz', 2);
  put('tune.semis', -5);
  put('fx.reverb.on', true);
  put('osc1.morph', 0.5);
  put('osc1.morph_to', 'tri');
  const out = serializePatch(internal) as any;
  assert.equal(out.filter2.cutoff_hz, 900);
  assert.equal(out.lfos[2].rate_hz, 2);
  assert.equal(out.transpose, -5);
  assert.equal(out.modules.reverb.on, true);
  assert.equal(out.oscs[0].morph, 0.5);
  assert.equal(out.oscs[0].morph_to, 'tri');
});

test('validatePatch: a wave outside the list and a fourth lfo are errors; an out-of-range number is one warning', () => {
  const badWave = validatePatch({ oscs: [{ wave: 'not_a_wave' }] });
  assert.equal(badWave.valid, false);
  assert.ok(badWave.errors.some((e) => e.includes('oscs[0].wave')));

  const four = validatePatch({ lfos: [{}, {}, {}, {}] });
  assert.equal(four.valid, false);
  assert.ok(four.errors.some((e) => e.startsWith('lfos:')));

  const range = validatePatch({ filter: { cutoff_hz: 40000 } });
  assert.equal(range.valid, true);
  assert.deepEqual(range.errors, []);
  assert.equal(range.warnings.length, 1);
  assert.match(range.warnings[0], /filter\.cutoff_hz/);
});
