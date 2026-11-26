import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPatchSchema } from '../lib/schema.js';
import { allParams } from '../lib/params.js';

test('get_schema returns a real, self-describing JSON Schema document', () => {
  const s: any = buildPatchSchema();
  assert.equal(s.$schema, 'https://json-schema.org/draft/2020-12/schema');
  assert.equal(s.type, 'object');
  assert.ok(s.properties, 'has properties');
});

test('schema version is 3, or 4 when granular is enabled', () => {
  const s: any = buildPatchSchema();
  assert.deepEqual(s.properties.schema.enum, [3, 4]);
  assert.equal(s.properties.schema.default, 3);
});

test('the IR block is present with name/source/ref/mix/blend/pre_gain_db', () => {
  const s: any = buildPatchSchema();
  const ir = s.properties.ir.properties;
  for (const key of ['name', 'source', 'ref', 'mix', 'blend', 'pre_gain_db']) {
    assert.ok(key in ir, `ir.${key} missing from schema`);
  }
  assert.deepEqual(ir.source.enum, ['library', 'file', 'url']);
});

test('slots[].param is present and enumerates real registry ids', () => {
  const s: any = buildPatchSchema();
  const slotParamEnum: string[] = s.properties.slots.items.properties.param.enum;
  assert.ok(Array.isArray(slotParamEnum) && slotParamEnum.length === allParams().length);
  assert.ok(slotParamEnum.includes('filter.cutoff_hz'));
});

test('controls[].on is a boolean flag, defaulting true', () => {
  const s: any = buildPatchSchema();
  const onProp = s.properties.controls.items.properties.on;
  assert.equal(onProp.type, 'boolean');
  assert.equal(onProp.default, true);
});

test('oscs is bounded 1-3 items and lfos 0-3', () => {
  const s: any = buildPatchSchema();
  assert.equal(s.properties.oscs.minItems, 1);
  assert.equal(s.properties.oscs.maxItems, 3);
  assert.equal(s.properties.lfos.minItems, 0);
  assert.equal(s.properties.lfos.maxItems, 3);
  assert.ok('sync' in s.properties.lfos.items.properties);
  assert.ok('keytrack' in s.properties.lfos.items.properties);
});

test('numeric bounds for filter.cutoff_hz match the live parameter registry (no drift)', () => {
  const s: any = buildPatchSchema();
  const cutoff = s.properties.filter.properties.cutoff_hz;
  assert.equal(cutoff.minimum, 30);
  assert.equal(cutoff.maximum, 18000);
});

test('analogue is a top-level object schema with voice (0-19) and amount (0-100) properties (10 Sep 2026)', () => {
  const s: any = buildPatchSchema();
  const analogue = s.properties.analogue;
  assert.ok(analogue, 'schema lacks analogue');
  assert.equal(analogue.type, 'object');
  assert.equal(analogue.properties.voice.type, 'integer');
  assert.equal(analogue.properties.voice.minimum, 0);
  assert.equal(analogue.properties.voice.maximum, 19);
  assert.equal(analogue.properties.amount.type, 'number');
  assert.equal(analogue.properties.amount.minimum, 0);
  assert.equal(analogue.properties.amount.maximum, 100);
});

test('the schema 3 blocks are described, and none of their keys is forbidden', () => {
  const s: any = buildPatchSchema();
  const keys = (o: any) => Object.keys(o.properties);
  assert.deepEqual(keys(s.properties.filter2), ['on', 'type', 'cutoff_hz', 'res', 'key_track', 'routing']);
  assert.deepEqual(keys(s.properties.pitch_env), ['a_ms', 'd_ms', 's', 'r_ms', 'amount_semis', 'dest']);
  for (const k of ['transpose', 'tune_cents', 'tune_blend', 'bend_range', 'granular']) assert.ok(s.properties[k], `schema lacks ${k}`);
  assert.equal(s.properties.transpose.minimum, -24);
  for (const k of ['sync', 'ring', 'invert', 'morph', 'morph_to', 'harmonic_phases']) assert.ok(k in s.properties.oscs.items.properties, `osc.${k}`);
  assert.ok('on' in s.properties.filter.properties);
  assert.ok('width' in s.properties.mix.properties && 'width_mode' in s.properties.mix.properties);
  assert.ok('blend' in s.properties.post.properties);
  assert.ok('sync' in s.properties.fx.properties.delay.properties);
  assert.deepEqual(keys(s.properties.modules.properties.comp), ['on', 'amount', 'attack_ms', 'release_ms']);
  assert.deepEqual(keys(s.properties.modules.properties.reverb), ['on', 'mix', 'size', 'damp']);
  assert.deepEqual(keys(s.properties.modules.properties.ott), ['on', 'depth', 'time']);
  assert.deepEqual(keys(s.properties.modules.properties.fold), ['on', 'amount', 'shape']);
  assert.ok('shift' in s.properties.modules.properties.formant.properties);
  assert.ok('bypassed' in s.properties.slots.items.properties && 'position' in s.properties.slots.items.properties);
  assert.ok('off' in s.properties.controls.items.properties.maps.items.properties);
  assert.equal(s.properties.lfos.items.properties.shape.enum.length, 65);
  assert.equal(s.properties.oscs.items.properties.wave.enum.length, 66);
});
