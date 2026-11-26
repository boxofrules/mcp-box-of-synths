import test from 'node:test';
import assert from 'node:assert/strict';
import { loadKnowledgeBase, searchKnowledge } from '../lib/knowledge.js';

test('the bundled knowledge base has all four kinds, non-empty', () => {
  const kb = loadKnowledgeBase();
  assert.ok(kb.synths.length > 0);
  assert.ok(kb.iconic.length > 0);
  assert.ok(kb.fx.length > 0);
  assert.ok(kb.drum_machines.length > 0);
});

test('search_knowledge finds a well-known iconic entry by artist+song tokens', () => {
  const results = searchKnowledge('Van Halen Jump', { kind: 'iconic' });
  assert.ok(results.length > 0);
  assert.equal(results[0].kind, 'iconic');
  const entry = results[0].entry as any;
  assert.equal(entry.artist, 'Van Halen');
});

test('search_knowledge ranks higher token overlap first', () => {
  const results = searchKnowledge('Roland TB-303 acid bassline', { kind: 'synths', limit: 5 });
  assert.ok(results.length > 0);
  for (let i = 1; i < results.length; i++) {
    assert.ok(results[i - 1].score >= results[i].score, 'results must be sorted by descending score');
  }
});

test('search_knowledge with no kind searches every array', () => {
  const results = searchKnowledge('chorus');
  const kinds = new Set(results.map((r) => r.kind));
  assert.ok(kinds.size >= 1);
  for (const r of results) assert.ok(['synths', 'iconic', 'fx', 'drum_machines', 'genres'].includes(r.kind));
});

test('limit defaults to 8 and clamps to the 1-50 range', () => {
  const dflt = searchKnowledge('a e i o u'); // common letters, broad match
  assert.ok(dflt.length <= 8);
  const clampedHigh = searchKnowledge('a e i o u', { limit: 999 });
  assert.ok(clampedHigh.length <= 50);
  const clampedLow = searchKnowledge('a e i o u', { limit: 0 });
  assert.ok(clampedLow.length <= 1);
});

test('an unmatched query returns an empty result set, not an error', () => {
  const results = searchKnowledge('zzzznonexistentqueryxyz123');
  assert.deepEqual(results, []);
});
