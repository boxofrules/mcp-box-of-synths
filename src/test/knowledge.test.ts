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

// The app's Database folder holds packs downloaded from the site ({entries:[{kind, payload}]}),
// whole knowledge files, bare arrays and .jsonl records. All of them must load (Reddit, 26 Nov:
// BOSYN_DATA_DIR pointed at the Database folder loaded zero records).
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { loadKnowledgeFrom } from '../lib/knowledge.js';

function scratch(files: Record<string, string>): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'bosyn-kb-'));
  for (const [name, body] of Object.entries(files)) writeFileSync(path.join(dir, name), body);
  return dir;
}

test('a site pack ({entries:[{kind, payload}]}) loads, payloads as objects or JSON strings', () => {
  const dir = scratch({
    'artists.json': JSON.stringify({
      pack: 'artists',
      entries: [
        { ref_id: 'a1', kind: 'iconic', payload: { id: 'a1', artist: 'Van Halen', song: 'Jump' } },
        { ref_id: 's1', kind: 'synth', payload: JSON.stringify({ id: 's1', name: 'Oberheim OB-Xa' }) },
        { ref_id: 'g1', kind: 'genre', payload: { id: 'g1', genre: 'dubstep', keywords: ['growl'] } },
        { ref_id: 't1', kind: 'glossary', payload: { id: 't1', term: 'detune', kind: 'concept' } },
        { ref_id: 'd1', kind: 'drum_machine', payload: { id: 'd1', name: 'TR-808', voices: [] } },
        { ref_id: 'f1', kind: 'fx', payload: { id: 'f1', kind: 'chorus', params: {} } },
        { ref_id: 'c1', kind: 'synth', payload: { id: 'catalog-1', name: 'Something', confidence: 'catalog' } },
        { ref_id: 'l1', kind: 'learned', payload: { request: 'x', patch: {} } },
      ],
    }),
  });
  try {
    const kb = loadKnowledgeFrom([dir]);
    assert.equal(kb.iconic.length, 1);
    assert.equal(kb.synths.length, 1, 'the catalog row and the learned design stay out');
    assert.equal(kb.genres.length, 1);
    assert.equal(kb.glossary.length, 1);
    assert.equal(kb.drum_machines.length, 1);
    assert.equal(kb.fx.length, 1);
    assert.equal((kb.iconic[0] as any).artist, 'Van Halen');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('whole knowledge files, bare arrays and .jsonl join from any file name, without duplicates', () => {
  const dir = scratch({
    'synths.json': JSON.stringify({ source: 'test source', synths: [{ id: 's1', name: 'Juno-60' }], iconic: [{ id: 'i1', artist: 'A' }] }),
    'games.json': JSON.stringify({ about: 'games', generated_at: 'now', iconic: [{ id: 'i1', artist: 'A' }, { id: 'i2', artist: 'B' }] }),
    'mine.iconic.json': JSON.stringify([{ id: 'i3', title: 'no artist field, table from the file name' }]),
    'learned.jsonl': `${JSON.stringify({ request: 'warm pad', patch: {} })}\n`,
    'extra.jsonl': `${JSON.stringify({ id: 'i4', song: 'Blue Monday' })}\nnot json\n${JSON.stringify({ id: 's2', name: 'Prophet-5' })}\n`,
    'params.generated.json': JSON.stringify({ params: [{ id: 'osc1.wave' }] }),
  });
  try {
    const kb = loadKnowledgeFrom([dir]);
    assert.equal(kb.source, 'test source');
    assert.deepEqual(kb.iconic.map((e: any) => e.id).sort(), ['i1', 'i2', 'i3', 'i4']);
    assert.deepEqual(kb.synths.map((e: any) => e.id).sort(), ['s1', 's2']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('several folders join; a missing folder is skipped and an empty one says so', () => {
  const a = scratch({ 'synths.json': JSON.stringify({ synths: [{ id: 's1' }] }) });
  const b = scratch({ 'p.json': JSON.stringify({ entries: [{ kind: 'synth', payload: { id: 's1' } }, { kind: 'synth', payload: { id: 's9' } }] }) });
  const empty = scratch({});
  try {
    const kb = loadKnowledgeFrom([a, path.join(a, 'nope'), b]);
    assert.deepEqual(kb.synths.map((e: any) => e.id), ['s1', 's9']);
    const none = loadKnowledgeFrom([empty]);
    assert.equal(none.synths.length, 0);
    assert.match(none.source, /no knowledge records found/);
    assert.match(loadKnowledgeFrom([path.join(empty, 'nope')]).source, /not installed/);
  } finally {
    for (const d of [a, b, empty]) rmSync(d, { recursive: true, force: true });
  }
});
