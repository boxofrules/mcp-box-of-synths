import test from 'node:test';
import assert from 'node:assert/strict';
import { validatePatch } from '../lib/validate.js';
import { canonicalize } from '../lib/recipe.js';
import { design } from '../lib/designer.js';
import { loadKnowledgeBase } from '../lib/knowledge.js';

test('a non-object patch is invalid with a single clear error', () => {
  const r = validatePatch('not an object');
  assert.equal(r.valid, false);
  assert.equal(r.errors.length, 1);
});

test('an empty object is valid (every field is optional; the contract is all-defaultable)', () => {
  const r = validatePatch({});
  assert.deepEqual(r.errors, []);
  assert.equal(r.valid, true);
});

test('the canonical output of any design_patch call validates clean', () => {
  const kb = loadKnowledgeBase();
  const patch = canonicalize(design('bright cutting lead', kb));
  const r = validatePatch(patch);
  assert.deepEqual(r.errors, []);
});

test('rejects a bad family enum', () => {
  const r = validatePatch({ family: 'orchestral' });
  assert.equal(r.valid, false);
  assert.ok(r.errors.some((e) => e.startsWith('family:')));
});

test('rejects a bad osc wave and an out-of-range filter cutoff', () => {
  const r = validatePatch({ oscs: [{ wave: 'triangle' }], filter: { cutoff_hz: 99999 } });
  assert.equal(r.valid, false);
  assert.ok(r.errors.some((e) => e.includes('oscs[0].wave')));
  assert.ok(r.errors.some((e) => e.includes('filter.cutoff_hz')));
});

test('rejects an oscs array with more than 3 entries', () => {
  const r = validatePatch({ oscs: [{}, {}, {}, {}] });
  assert.ok(r.errors.some((e) => e.startsWith('oscs:')));
});

test('rejects more than 2 lfos', () => {
  const r = validatePatch({ lfos: [{}, {}, {}] });
  assert.ok(r.errors.some((e) => e.startsWith('lfos:')));
});

test('rejects an unknown control-map target', () => {
  const r = validatePatch({ controls: [{ id: 'x', maps: [{ target: 'not.a.real.target' }] }] });
  assert.ok(r.errors.some((e) => e.includes('maps[0].target')));
});

test('rejects a control with no id', () => {
  const r = validatePatch({ controls: [{ label: 'NO ID' }] });
  assert.ok(r.errors.some((e) => e.includes('controls[0].id')));
});

test('rejects a slot referencing an unknown param id', () => {
  const r = validatePatch({ slots: [{ param: 'not.a.real.param' }] });
  assert.ok(r.errors.some((e) => e.includes('slots[0].param')));
});

test('accepts a slot referencing a real param id', () => {
  const r = validatePatch({ slots: [{ param: 'filter.cutoff_hz', label: 'CUTOFF' }] });
  assert.deepEqual(r.errors, []);
});

test('rejects wrong types for booleans and numbers', () => {
  const r = validatePatch({ mono: 'yes', glide_ms: 'fast' });
  assert.ok(r.errors.some((e) => e.startsWith('mono:')));
  assert.ok(r.errors.some((e) => e.startsWith('glide_ms:')));
});

test('rejects a bad ir.source enum but accepts a good one', () => {
  const bad = validatePatch({ ir: { source: 'cloud' } });
  assert.ok(bad.errors.some((e) => e.startsWith('ir.source:')));
  const good = validatePatch({ ir: { source: 'library' } });
  assert.deepEqual(good.errors, []);
});

test('accepts a well-formed analogue block (10 Sep 2026)', () => {
  const r = validatePatch({ analogue: { voice: 10, amount: 50 } });
  assert.deepEqual(r.errors, []);
  assert.equal(r.valid, true);
});

test('rejects an out-of-range analogue.voice or analogue.amount', () => {
  const badVoice = validatePatch({ analogue: { voice: 25, amount: 50 } });
  assert.equal(badVoice.valid, false);
  assert.ok(badVoice.errors.some((e) => e.includes('analogue.voice')));

  const badAmount = validatePatch({ analogue: { voice: 0, amount: 150 } });
  assert.equal(badAmount.valid, false);
  assert.ok(badAmount.errors.some((e) => e.includes('analogue.amount')));
});

test('rejects a non-object analogue', () => {
  const r = validatePatch({ analogue: 'not an object' });
  assert.equal(r.valid, false);
  assert.ok(r.errors.some((e) => e === 'analogue: must be an object'));
});
