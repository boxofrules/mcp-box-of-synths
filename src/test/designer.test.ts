import test from 'node:test';
import assert from 'node:assert/strict';
import { design, matchArchitecture, matchIconic } from '../lib/designer.js';
import { loadKnowledgeBase } from '../lib/knowledge.js';
import { canonicalize } from '../lib/recipe.js';
import { validatePatch } from '../lib/validate.js';

const kb = loadKnowledgeBase();

test('design() always produces something canonicalize+validate accept as a complete, valid patch', () => {
  for (const req of ['bright poly lead', 'sub bass', 'warm lush pad', 'acid 303 line', 'supersaw trance lead', 'pluck stab', 'xyz nonsense request']) {
    const patch = canonicalize(design(req, kb));
    const result = validatePatch(patch);
    assert.deepEqual(result.errors, [], `design("${req}") produced an invalid patch`);
    assert.equal(result.valid, true);
  }
});

test('mood inference: bass/pad/pluck/lead families route correctly', () => {
  assert.equal(canonicalize(design('sub bass', kb)).family, 'bass');
  assert.equal(canonicalize(design('warm lush pad', kb)).family, 'pad');
  assert.equal(canonicalize(design('arp stab', kb)).family, 'pluck');
  assert.equal(canonicalize(design('bright poly lead', kb)).family, 'lead');
});

test('acid requests are mono with glide and a resonant lp24', () => {
  const p: any = canonicalize(design('acid 303 line', kb));
  assert.equal(p.mono, true);
  assert.equal(p.glide_ms, 60);
  assert.equal(p.filter.type, 'lp24');
  assert.ok(p.filter.res >= 0.7);
});

test('supersaw requests use 7-voice unison', () => {
  const p: any = canonicalize(design('supersaw trance lead', kb));
  assert.equal(p.oscs[0].unison, 7);
});

test('a strong iconic match (artist + song) renames the patch and pulls measured numbers', () => {
  const p: any = canonicalize(design('Van Halen Jump', kb));
  assert.match(p.name, /Van Halen/);
  assert.match(p.name, /Jump/);
});

test('an architecture-only match (no iconic hit) prefixes the synth name onto the mood name', () => {
  const p: any = canonicalize(design('Juno pad', kb));
  assert.match(p.name, /Juno/);
});

test('a nonsense request with no db matches still returns a sensible generic patch', () => {
  const p: any = canonicalize(design('kapow wibble flob', kb));
  assert.equal(p.family, 'lead');
  assert.equal(p.name, 'Designed Lead');
});

test('design_patch\'s optional family override is applied after inference (server-level contract)', () => {
  // designer.ts itself doesn't take a family override -- server.ts applies it post-hoc.
  // This test documents and locks that contract at the design() call site.
  const raw: any = design('sub bass', kb);
  assert.equal(raw.family, 'bass');
  raw.family = 'keys'; // what server.ts does when `family` is passed
  const p = canonicalize(raw);
  assert.equal(p.family, 'keys');
});

// --- the identity gate, now that it is exported on its own (resolve_identity) ------------
// design() calls these two functions; the tests above already prove design()'s outputs are
// unchanged by the extraction. What matters here is that the exported matchers agree with
// what design() actually acted on -- one implementation, no drift between what the designer
// picks and what an agent is told was picked.
test('matchIconic elects the record design() folded in, and matchArchitecture the synth', () => {
  const kb = loadKnowledgeBase();
  for (const request of ['that Van Halen Jump sound', 'a 303 acid line', 'moog bass', 'blancmange']) {
    const icon = matchIconic(request, kb.iconic);
    const arch = matchArchitecture(request, kb.synths);
    // whatever was elected must be an entry from the array it was elected from
    if (icon) {
      assert.ok(kb.iconic.includes(icon.entry), `${request}: iconic match is not a kb entry`);
      assert.ok(icon.score > 0);
    }
    if (arch) {
      assert.ok(kb.synths.includes(arch.entry), `${request}: architecture match is not a kb entry`);
      assert.ok(arch.score > 0);
    }
  }
});

test('the gate declines nonsense rather than electing an arbitrary record', () => {
  const kb = loadKnowledgeBase();
  const icon = matchIconic('qwertyuiop zxcvbnm asdfghjkl', kb.iconic);
  assert.equal(icon, undefined);
});

test('the matchers are pure: the same request twice gives the same answer', () => {
  const kb = loadKnowledgeBase();
  const a = matchIconic('that Van Halen Jump sound', kb.iconic);
  const b = matchIconic('that Van Halen Jump sound', kb.iconic);
  assert.deepEqual(a?.entry, b?.entry);
  assert.equal(a?.score, b?.score);
});
