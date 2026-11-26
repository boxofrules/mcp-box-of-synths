import test from 'node:test';
import assert from 'node:assert/strict';
import { canonicalize, parsePatch, serializePatch } from '../lib/recipe.js';

test('empty input parses to the full documented defaults', () => {
  const p = canonicalize({});
  assert.equal(p.name, 'Untitled'); // fromVar's own missing-name default
  assert.equal(p.family, 'lead');
  assert.equal((p.oscs as unknown[]).length, 1);
  const osc0 = (p.oscs as any[])[0];
  assert.deepEqual(osc0, { wave: 'saw', octave: 0, detune_cents: 0, pw: 0.5, level: 1, unison: 1, unison_detune_cents: 10 });
  assert.deepEqual(p.sub, { wave: 'square', octave: -1, level: 0 });
  assert.equal(p.noise, 0);
  assert.deepEqual(p.filter, { type: 'lp24', cutoff_hz: 4000, res: 0.1, env_amount: 0, key_track: 0.5, drive: 0 });
  assert.deepEqual(p.amp_env, { a_ms: 5, d_ms: 200, s: 0.8, r_ms: 300 });
  assert.deepEqual(p.filter_env, { a_ms: 2, d_ms: 300, s: 0.3, r_ms: 300 });
  assert.equal(p.glide_ms, 0);
  assert.equal(p.mono, false);
  assert.deepEqual(p.velocity_to, { amp: 0.5, cutoff: 0 });
  assert.deepEqual(p.ir, { name: '', source: '', ref: '', mix: 0, blend: 1, pre_gain_db: 0 });
  assert.deepEqual(p.slots, []);
  assert.deepEqual(p.controls, []);
  assert.deepEqual(p.values, {});
  assert.equal(p.schema, 3);
});

test('schema always serializes as 3 (4 with granular enabled), even if a different value was read in', () => {
  const p1 = canonicalize({ schema: 1 });
  assert.equal(p1.schema, 3);
  const p2 = canonicalize({ schema: 999 });
  assert.equal(p2.schema, 3);
  const p3 = canonicalize({}); // schema missing entirely
  assert.equal(p3.schema, 3);
  const p4 = canonicalize({ granular: { enabled: true } });
  assert.equal(p4.schema, 4);
  assert.deepEqual(p4.granular, { enabled: true }, 'granular is carried through');
});

test('lfos is always a fixed 3-element array; an unspecified trailing slot keeps the ' +
  'struct default (dest "pitch"), not the per-field parse default ("cutoff")', () => {
  const oneLfo = canonicalize({ lfos: [{ shape: 'square', rate_hz: 2, dest: 'amp', amount: 0.5, delay_ms: 10 }] });
  const lfos = oneLfo.lfos as any[];
  assert.equal(lfos.length, 3, 'lfos must always serialize as exactly 3 entries');
  assert.deepEqual(lfos[0], { shape: 'square', rate_hz: 2, sync: '', dest: 'amp', amount: 0.5, delay_ms: 10 });
  assert.deepEqual(lfos[1], { shape: 'tri', rate_hz: 5, sync: '', dest: 'pitch', amount: 0, delay_ms: 0 }, 'untouched slot keeps struct defaults, dest=pitch');

  const noLfos = canonicalize({});
  const lfos2 = noLfos.lfos as any[];
  assert.equal(lfos2.length, 3);
  assert.equal(lfos2[0].dest, 'pitch');
  assert.equal(lfos2[1].dest, 'pitch');
  assert.equal(lfos2[2].dest, 'pitch');
});

test('an lfo object present but missing its own "dest" key defaults to "cutoff" (not "pitch")', () => {
  const p = canonicalize({ lfos: [{ shape: 'sine' }] });
  const lfos = p.lfos as any[];
  assert.equal(lfos[0].dest, 'cutoff', 'per-field parse default for a present-but-incomplete lfo object');
  assert.equal(lfos[1].dest, 'pitch', 'untouched second slot keeps the struct default');
});

test('oscs length becomes numOscs, clamped 1-3; extra input oscs beyond 3 are dropped', () => {
  const p1 = canonicalize({ oscs: [{ wave: 'square' }, { wave: 'tri' }] });
  assert.equal((p1.oscs as any[]).length, 2);

  const p2 = canonicalize({ oscs: [{}, {}, {}, {}, {}] }); // 5 given, only first 3 kept
  assert.equal((p2.oscs as any[]).length, 3);

  const p3 = canonicalize({ oscs: [] }); // empty array clamps up to 1
  assert.equal((p3.oscs as any[]).length, 1);
  assert.equal((p3.oscs as any[])[0].wave, 'saw');
});

test('unrecognised enum strings fall back to their documented defaults, never throw', () => {
  const p = canonicalize({
    oscs: [{ wave: 'bogus-wave' }],
    filter: { type: 'bogus-filter' },
    sub: { wave: 'bogus-sub' },
    lfos: [{ shape: 'bogus-shape', dest: 'bogus-dest' }],
  });
  assert.equal((p.oscs as any[])[0].wave, 'saw');
  assert.equal((p.filter as any).type, 'lp24');
  assert.equal((p.sub as any).wave, 'square');
  assert.equal((p.lfos as any[])[0].shape, 'tri');
  assert.equal((p.lfos as any[])[0].dest, 'cutoff'); // destIdx's own not-found fallback
});

test('controls with an empty/missing id are dropped, matching fromVar', () => {
  const p = canonicalize({ controls: [{ id: '', label: 'X' }, { id: 'good', label: 'GOOD' }] });
  const controls = p.controls as any[];
  assert.equal(controls.length, 1);
  assert.equal(controls[0].id, 'good');
});

test('slots with an empty/missing param are dropped, matching fromVar', () => {
  const p = canonicalize({ slots: [{ param: '' }, { param: 'filter.cutoff_hz', label: 'CUTOFF' }] });
  const slots = p.slots as any[];
  assert.equal(slots.length, 1);
  assert.equal(slots[0].param, 'filter.cutoff_hz');
});

test('every declared control seeds a values[] entry at its default unless already present', () => {
  const p = canonicalize({
    controls: [{ id: 'bright', default: 0.5 }],
    values: { bright: 0.9 }, // already present -- must not be overwritten
  });
  assert.equal((p.values as any).bright, 0.9);

  const p2 = canonicalize({ controls: [{ id: 'res', default: 0.25 }] });
  assert.equal((p2.values as any).res, 0.25);
});

test('control label defaults to id.toUpperCase()', () => {
  const p = canonicalize({ controls: [{ id: 'wide' }] });
  assert.equal((p.controls as any[])[0].label, 'WIDE');
});

test('unison clamps to 1-7 and numOscs clamps within 1-3 on parsePatch (internal shape)', () => {
  const internal = parsePatch({ oscs: [{ unison: 99 }] });
  assert.equal(internal.oscs[0].unison, 7);
  assert.equal(internal.numOscs, 1);
});

test('setting an osc index beyond numOscs is retained internally but not serialized until numOscs is raised', () => {
  const internal = parsePatch({ oscs: [{ wave: 'saw' }] }); // numOscs = 1
  internal.oscs[2].wave = 1; // osc3.wave = square, set directly on the backing array
  const out = serializePatch(internal);
  assert.equal((out.oscs as any[]).length, 1, 'osc3 not serialized while numOscs is 1');
  internal.numOscs = 3;
  const out2 = serializePatch(internal);
  assert.equal((out2.oscs as any[]).length, 3);
  assert.equal((out2.oscs as any[])[2].wave, 'square');
});

test('non-object input (string/number/array/null) parses to full defaults rather than throwing', () => {
  for (const bad of ['not json', 42, null, undefined, [1, 2, 3]] as unknown[]) {
    const p = canonicalize(bad);
    assert.equal(p.schema, 3);
    assert.equal((p.oscs as any[]).length, 1);
  }
});

test('analogue defaults to {voice: 4, amount: 0} (10 Sep 2026)', () => {
  const p = canonicalize({});
  assert.deepEqual(p.analogue, { voice: 4, amount: 0 });
});

test('a supplied analogue block within range survives canonicalize unchanged', () => {
  const p = canonicalize({ analogue: { voice: 10, amount: 55 } });
  assert.deepEqual(p.analogue, { voice: 10, amount: 55 });
});

test('out-of-range analogue.voice/analogue.amount are clamped at parse time', () => {
  const p = canonicalize({ analogue: { voice: 99, amount: 500 } });
  assert.deepEqual(p.analogue, { voice: 19, amount: 100 });
});

test('FM and additive fields round-trip (6 Sep): fm_from, fm_index, fm_env, ratio, feedback, harmonics', () => {
  const p = parsePatch({
    oscs: [
      { wave: 'sine', fm_from: 2, fm_index: 3.5, fm_env: 0.6 },
      { wave: 'sine', level: 0, ratio: 14, feedback: 0.25 },
      { wave: 'harmonic', harmonics: [1, 0.5, 0.25] },
    ],
  });
  const out = serializePatch(p).oscs as Record<string, unknown>[];
  assert.equal(out[0].fm_from, 2);
  assert.equal(out[0].fm_index, 3.5);
  assert.equal(out[0].fm_env, 0.6);
  assert.equal(out[1].ratio, 14);
  assert.equal(out[1].feedback, 0.25);
  assert.equal(out[2].wave, 'harmonic');
  assert.deepEqual(out[2].harmonics, [1, 0.5, 0.25]);
  assert.equal('fm_from' in out[1], false, 'a plain oscillator carries no FM keys');
});
