// clamp_patch: the forgiving door, with a receipt. The point of these tests is the receipt --
// canonicalize() is already covered by recipe.test.ts, so what matters here is that every
// change it makes silently is reported, and that nothing the caller did NOT do gets reported
// (defaults filled into absent fields are not changes, and would drown the real signal).
import test from 'node:test';
import assert from 'node:assert/strict';

import { clampPatch } from '../lib/clamp.js';
import { validatePatch } from '../lib/validate.js';

test('an out-of-range number is clamped, and the change is reported with both values', () => {
  const r = clampPatch({ filter: { cutoff_hz: 40000 } });
  const change = r.changes.find((c) => c.path === 'filter.cutoff_hz');
  assert.ok(change, JSON.stringify(r.changes));
  assert.equal(change.action, 'clamped');
  assert.equal(change.from, 40000);
  assert.ok((change.to as number) <= 18000);
  assert.equal(r.changed, true);
});

test('an unrecognised field is dropped, and said to be dropped', () => {
  const r = clampPatch({ family: 'pad', not_a_real_field: 'hello' });
  assert.ok(r.changes.some((c) => c.path === 'not_a_real_field' && c.action === 'dropped'));
});

test('a patch that is already canonical reports no changes at all', () => {
  const canonical = clampPatch({}).patch;
  const again = clampPatch(canonical);
  assert.deepEqual(again.changes, [], JSON.stringify(again.changes, null, 2));
  assert.equal(again.changed, false);
});

test('defaults filled into absent fields are not reported as changes', () => {
  // one field in, so anything reported beyond it would be a default masquerading as a change
  const r = clampPatch({ family: 'bass' });
  assert.deepEqual(r.changes, [], JSON.stringify(r.changes, null, 2));
});

test('oscillators past the limit of 3 are dropped, and each is named', () => {
  const four = [1, 2, 3, 4].map(() => ({ wave: 'saw', level: 0.5 }));
  const r = clampPatch({ oscs: four });
  assert.ok(r.changes.some((c) => c.path === 'oscs[3]' && c.action === 'dropped'), JSON.stringify(r.changes));
});

test('a third LFO is dropped the same way', () => {
  const three = [1, 2, 3].map(() => ({ shape: 'tri', rate_hz: 1 }));
  const r = clampPatch({ lfos: three });
  assert.ok(r.changes.some((c) => c.path === 'lfos[2]' && c.action === 'dropped'), JSON.stringify(r.changes));
});

test('every out-of-range number is pulled into range, and each move is reported', () => {
  const nasty = {
    filter: { cutoff_hz: -999, res: 40 },
    oscs: [{ level: 12, unison: 99 }],
    noise: 5,
    mix: { gain_db: 400 },
    junk: { nested: [1, 2, 3] },
  };
  const r = clampPatch(nasty);
  const patch = r.patch as any;
  assert.ok(patch.filter.cutoff_hz >= 30 && patch.filter.cutoff_hz <= 18000, `cutoff ${patch.filter.cutoff_hz}`);
  assert.ok(patch.filter.res <= 0.98, `res ${patch.filter.res}`);
  assert.ok(patch.noise <= 1, `noise ${patch.noise}`);
  assert.ok(patch.oscs[0].level <= 1 && patch.oscs[0].unison <= 7);
  // and none of that happened silently
  for (const p of ['filter.cutoff_hz', 'filter.res', 'noise', 'oscs[0].level', 'oscs[0].unison']) {
    assert.ok(r.changes.some((c) => c.path === p && c.action === 'clamped'), `${p} was clamped without saying so`);
  }
  assert.equal(validatePatch(r.patch).valid, true, JSON.stringify(validatePatch(r.patch).errors));
});

test('a bad enum is NOT guessed at: it survives, and is reported as a remaining error', () => {
  const r = clampPatch({ family: 'not-a-family' });
  assert.equal((r.patch as any).family, 'not-a-family', 'clamp must not invent a family the caller never asked for');
  assert.ok(r.remaining_errors && r.remaining_errors.length > 0);
  assert.match(r.remaining_errors!.join(' '), /family/);
});

test('remaining_errors is absent when the clamped result validates clean', () => {
  const r = clampPatch({ filter: { cutoff_hz: 40000 } });
  assert.equal(r.remaining_errors, undefined, JSON.stringify(r.remaining_errors));
});

test('a non-object input returns the default patch and says so instead of a giant diff', () => {
  const r = clampPatch('not a patch');
  assert.equal(r.changed, true);
  assert.deepEqual(r.changes, []);
  assert.match(r.note ?? '', /not an object/);
  assert.equal(validatePatch(r.patch).valid, true);
});

test('the change list is capped rather than returned unbounded', () => {
  const wide: Record<string, unknown> = {};
  for (let i = 0; i < 500; i++) wide[`junk_${i}`] = i;
  const r = clampPatch(wide);
  assert.equal(r.truncated, true);
  assert.ok(r.changes.length <= 200, `got ${r.changes.length}`);
});
