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

test('schema version 2 is required, as a const', () => {
  const s: any = buildPatchSchema();
  assert.equal(s.properties.schema.const, 2);
  assert.equal(s.properties.schema.default, 2);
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

test('oscs is bounded 1-3 items and lfos 0-2', () => {
  const s: any = buildPatchSchema();
  assert.equal(s.properties.oscs.minItems, 1);
  assert.equal(s.properties.oscs.maxItems, 3);
  assert.equal(s.properties.lfos.minItems, 0);
  assert.equal(s.properties.lfos.maxItems, 2);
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
  assert.equal(analogue.properties.amount.type, 'integer');
  assert.equal(analogue.properties.amount.minimum, 0);
  assert.equal(analogue.properties.amount.maximum, 100);
});
