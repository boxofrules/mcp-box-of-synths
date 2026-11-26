import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { allParams, findParam, paramGroups, resolveValue } from '../lib/params.js';
import { parsePatch, serializePatch } from '../lib/recipe.js';
import { PARAMS_JSON_PATH } from '../lib/paths.js';

test('the registry has exactly the params SynthParams.h (plus hand-added exceptions) defines, no duplicates', () => {
  const generated = JSON.parse(readFileSync(PARAMS_JSON_PATH, 'utf8')) as { count: number };
  const all = allParams();
  assert.equal(all.length, generated.count);
  const ids = new Set(all.map((d) => d.id));
  assert.equal(ids.size, generated.count);
});

test('every param has a working get/set pair round-tripping through a fresh patch', () => {
  for (const def of allParams()) {
    const p = parsePatch({});
    const before = def.get(p);
    assert.equal(typeof before, 'number', `${def.id}.get() must return a number`);
    def.set(p, def.min);
    assert.ok(def.get(p) >= def.min - 1e-9, `${def.id} after set(min)`);
    def.set(p, def.max);
    assert.ok(def.get(p) <= def.max + 1e-9, `${def.id} after set(max)`);
  }
});

test('list_params group filter (paramGroups) covers every group used by a param', () => {
  const groups = paramGroups();
  const used = new Set(allParams().map((d) => d.group));
  for (const g of used) assert.ok(groups.includes(g), `missing group "${g}"`);
});

test('findParam is case-sensitive on id and returns undefined for unknown ids', () => {
  assert.ok(findParam('filter.cutoff_hz'));
  assert.equal(findParam('FILTER.CUTOFF_HZ'), undefined);
  assert.equal(findParam('not.a.real.param'), undefined);
});

test('resolveValue clamps floats and rounds ints to the registry range', () => {
  const cutoff = findParam('filter.cutoff_hz')!;
  assert.equal(resolveValue(cutoff, 99999), 18000);
  assert.equal(resolveValue(cutoff, -50), 30);

  const octave = findParam('osc1.octave')!;
  assert.equal(resolveValue(octave, 2.6), 3);
  assert.equal(resolveValue(octave, -9), -3);
});

test('resolveValue accepts a choice by display label or by raw recipe string, case-insensitively', () => {
  const filterType = findParam('filter.type')!; // choices ["LP24","LP12","HP12","BP12"]
  assert.equal(resolveValue(filterType, 'LP12'), 1);
  assert.equal(resolveValue(filterType, 'lp12'), 1); // raw recipe string, lowercase
  assert.equal(resolveValue(filterType, 2), 2);
  assert.equal(resolveValue(filterType, 99), 3, 'out-of-range numeric index clamps to the top choice');
});

test('resolveValue for bool accepts booleans, numbers and common string spellings', () => {
  const mono = findParam('mono')!;
  assert.equal(resolveValue(mono, true), 1);
  assert.equal(resolveValue(mono, false), 0);
  assert.equal(resolveValue(mono, 1), 1);
  assert.equal(resolveValue(mono, 'on'), 1);
  assert.equal(resolveValue(mono, 'off'), 0);
  assert.equal(resolveValue(mono, 'true'), 1);
});

test('oscs.count get/set resizes the serialized oscs array', () => {
  const def = findParam('oscs.count')!;
  const p = parsePatch({ oscs: [{}] });
  assert.equal(def.get(p), 1);
  def.set(p, 3);
  assert.equal(serializePatch(p).oscs && (serializePatch(p).oscs as any[]).length, 3);
  def.set(p, 1);
  assert.equal((serializePatch(p).oscs as any[]).length, 1);
});

test('the ir.pre_gain id/field-name mismatch: registry id "ir.pre_gain" addresses recipe field "ir.pre_gain_db"', () => {
  const def = findParam('ir.pre_gain')!;
  const p = parsePatch({});
  def.set(p, 6);
  const out = serializePatch(p);
  assert.equal((out.ir as any).pre_gain_db, 6);
});

test('analogue.voice and analogue.amount are registered with the right kind/range/default (10 Sep 2026)', () => {
  const voice = findParam('analogue.voice')!;
  assert.ok(voice, 'analogue.voice must be a known param id');
  assert.equal(voice.kind, 'int'); // the UI value, 1..20; the recipe JSON field is 0..19
  assert.equal(voice.min, 1);
  assert.equal(voice.max, 20);
  assert.equal(voice.default, 5);

  const amount = findParam('analogue.amount')!;
  assert.ok(amount, 'analogue.amount must be a known param id');
  assert.equal(amount.kind, 'float');
  assert.equal(amount.min, 0);
  assert.equal(amount.max, 100);
  assert.equal(amount.default, 0);
});

test('analogue.voice and analogue.amount get/set round-trip through a fresh patch', () => {
  const p = parsePatch({});
  const voice = findParam('analogue.voice')!;
  const amount = findParam('analogue.amount')!;
  assert.equal(voice.get(p), 5); // stored 4 (recipe JSON), shown as 5
  assert.equal(amount.get(p), 0);
  voice.set(p, 10);
  amount.set(p, 55);
  assert.equal(voice.get(p), 10);
  assert.equal(serializePatch(p).analogue && (serializePatch(p).analogue as any).voice, 9, 'the recipe stores one lower');
  assert.equal(amount.get(p), 55);
  voice.set(p, 99);
  amount.set(p, 500);
  assert.equal(voice.get(p), 20);
  assert.equal((serializePatch(p).analogue as any).voice, 19);
  assert.equal(amount.get(p), 100);
});
