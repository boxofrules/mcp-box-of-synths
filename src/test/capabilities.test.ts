// The descriptor and the handshake. The descriptor's job is to be complete and honest --
// every closed vocabulary present, every reported feature reflecting this machine -- so the
// tests check it against the same constants the contract is built from rather than against
// a copy of the expected values, which would only prove the copy matched itself.
import test from 'node:test';
import assert from 'node:assert/strict';

import { MIN_SCHEMA_VERSION, buildCapabilities, contractVersion, serverVersion } from '../lib/capabilities.js';
import { runtimeFacts } from '../lib/runtime.js';

/** The descriptor is handed its host facts; the tests go through the real assembler so they
 *  exercise the same wiring the tool does. */
const snapshot = async () => buildCapabilities(await runtimeFacts());
import { SCHEMA_VERSION, FAMILIES, FX_REFS, CONTROL_TARGETS, defaultModules } from '../lib/recipe.js';
import { allParams } from '../lib/params.js';
import { KNOWLEDGE_KINDS } from '../lib/knowledge.js';

test('serverVersion comes from package.json, not a second hard-coded string', () => {
  assert.match(serverVersion(), /^\d+\.\d+\.\d+/);
  assert.notEqual(serverVersion(), '0.0.0');
});

test('contract_version with no client just states the contract', () => {
  const r = contractVersion();
  assert.equal(r.schema, SCHEMA_VERSION);
  assert.equal(r.min_schema, MIN_SCHEMA_VERSION);
  assert.equal(r.compatible, undefined);
  assert.equal(r.action, undefined);
});

test('an exact-match client is compatible', () => {
  const r = contractVersion(SCHEMA_VERSION);
  assert.equal(r.compatible, true);
  assert.equal(r.action, 'ok');
});

test('a client newer than the server is refused, and told to update the server', () => {
  const r = contractVersion(SCHEMA_VERSION + 1);
  assert.equal(r.compatible, false);
  assert.equal(r.action, 'upgrade_server');
  assert.match(r.message ?? '', /only writes and validates up to/);
});

test('an older but still-readable client is compatible, with the reason spelled out', () => {
  const r = contractVersion(1);
  assert.equal(r.compatible, true);
  assert.equal(r.action, 'ok');
  assert.match(r.message ?? '', /older spellings/);
});

test('a client below the readable floor is refused', () => {
  const r = contractVersion(MIN_SCHEMA_VERSION - 1);
  assert.equal(r.compatible, false);
  assert.equal(r.action, 'upgrade_client');
});

test('a non-integer schema is rejected as input, not treated as a version', () => {
  for (const bad of [1.5, 0, -2, NaN]) {
    const r = contractVersion(bad);
    assert.equal(r.compatible, false, `${bad} should not be a usable schema version`);
    assert.equal(r.action, 'upgrade_client');
  }
});

test('the descriptor carries every closed vocabulary in the contract', async () => {
  const caps = await snapshot();
  // the vocabularies are the real exported constants, not copies
  assert.deepEqual(caps.vocabulary.families, FAMILIES);
  assert.deepEqual(caps.vocabulary.fx_refs, FX_REFS);
  assert.deepEqual(caps.vocabulary.control_targets, CONTROL_TARGETS);
  assert.deepEqual(caps.vocabulary.modules, Object.keys(defaultModules()));
  assert.deepEqual(caps.vocabulary.knowledge_kinds, KNOWLEDGE_KINDS);
  // nothing empty: an empty vocabulary would silently tell a caller "no legal values"
  for (const [name, values] of Object.entries(caps.vocabulary) as [string, readonly string[]][]) {
    assert.ok(values.length > 0, `vocabulary.${name} is empty`);
  }
});

test('the descriptor reports the registry, the knowledge base and the contract accurately', async () => {
  const caps = await snapshot();
  assert.equal(caps.params.count, allParams().length);
  assert.equal(caps.contract.schema, SCHEMA_VERSION);

  const counts = caps.knowledge.counts as Record<string, number>;
  for (const kind of KNOWLEDGE_KINDS) assert.equal(typeof counts[kind], 'number');
  assert.equal(
    caps.knowledge.total,
    Object.values(counts).reduce((a, b) => a + b, 0),
  );
  assert.ok((caps.knowledge.total as number) > 0, 'the bundled knowledge base should not be empty');
});

test('render availability tracks BOSYN_BINARY, so the descriptor never promises what this machine cannot do', async () => {
  const prev = process.env.BOSYN_BINARY;
  process.env.BOSYN_BINARY = '/tmp/definitely-not-a-real-bosyn-binary-xyz';
  try {
    const caps = await snapshot();
    const render = caps.features.render as Record<string, unknown>;
    assert.equal(render.available, false);
    assert.ok(typeof render.reason === 'string' && render.reason.length > 0);
  } finally {
    if (prev === undefined) delete process.env.BOSYN_BINARY;
    else process.env.BOSYN_BINARY = prev;
  }
});

test('the server declares that it runs no inference of its own', async () => {
  const caps = await snapshot();
  assert.equal(caps.server.inference, 'none');
});
