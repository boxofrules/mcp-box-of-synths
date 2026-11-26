import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

// BOSYN_PRESET_DIR: where statusPath() (plugin.ts) lives, same pattern as plugin.test.ts and
// presets.test.ts. BOSYN_SETTINGS_FILE: the JUCE PropertiesFile path, pointed at a scratch
// file for the whole suite so no test here ever touches a real install.
const scratch = mkdtempSync(path.join(tmpdir(), 'bosyn-licence-'));
process.env.BOSYN_PRESET_DIR = scratch;
const settingsPath = path.join(scratch, 'Box of Synths.settings');
process.env.BOSYN_SETTINGS_FILE = settingsPath;

const { settingsFile, readSettings, licenceState } = await import('../lib/licence.js');
const { statusPath } = await import('../lib/plugin.js');
const { buildServer } = await import('../lib/mcpServer.js');

test.after(() => {
  delete process.env.BOSYN_PRESET_DIR;
  delete process.env.BOSYN_SETTINGS_FILE;
  delete process.env.BOSYN_LICENCE_STATE;
  rmSync(scratch, { recursive: true, force: true });
});

/** Every test starts from a clean slate: no status.json, no settings file, no env override --
 *  none of licence.ts's functions cache, so this is enough to keep tests independent without a
 *  shared beforeEach hook (matching this repo's other scratch-dir test files). */
function reset() {
  rmSync(statusPath(), { force: true });
  rmSync(settingsPath, { force: true });
  delete process.env.BOSYN_LICENCE_STATE;
}

test('settingsFile honours BOSYN_SETTINGS_FILE', () => {
  reset();
  assert.equal(settingsFile(), settingsPath);
});

test('readSettings parses <VALUE name="..." val="..."/> pairs regardless of attribute order, and decodes entities', () => {
  reset();
  const xml =
    '<?xml version="1.0" encoding="UTF-8"?>\n<PROPERTIES>\n' +
    '  <VALUE name="bosyn_licence_state" val="unlocked"/>\n' +
    '  <VALUE val="bos_abc123" name="bosyn_site_token"/>\n' +
    '  <VALUE name="bosyn_site_url" val="https://boxofsynths.com"/>\n' +
    '  <VALUE name="bosyn_licence_key" val="XXXX-YYYY&amp;ZZZZ"/>\n' +
    '  <VALUE name="bosyn_machine_name" val="James&apos;s Mac"/>\n' +
    '  <VALUE name="bosyn_licence_ok_until" val="1799999999999"/>\n' +
    '</PROPERTIES>\n';
  writeFileSync(settingsPath, xml);

  const parsed = readSettings();
  assert.equal(parsed.bosyn_licence_state, 'unlocked');
  assert.equal(parsed.bosyn_site_token, 'bos_abc123');
  assert.equal(parsed.bosyn_site_url, 'https://boxofsynths.com');
  assert.equal(parsed.bosyn_licence_key, 'XXXX-YYYY&ZZZZ');
  assert.equal(parsed.bosyn_machine_name, "James's Mac");
  assert.equal(parsed.bosyn_licence_ok_until, '1799999999999');
});

test('readSettings tolerates a missing settings file', () => {
  reset();
  assert.equal(existsSync(settingsPath), false);
  assert.deepEqual(readSettings(), {});
});

test('licenceState is "unknown" and NOT activated when nothing has been written anywhere', () => {
  reset();
  const info = licenceState();
  assert.equal(info.state, 'unknown');
  assert.equal(info.activated, false);
  assert.equal(info.source, 'none');
});

test('licenceState reads the settings file\'s bosyn_licence_state when there is no status.json', () => {
  reset();
  writeFileSync(
    settingsPath,
    '<PROPERTIES><VALUE name="bosyn_licence_state" val="trial"/><VALUE name="bosyn_machine_name" val="Studio Mac"/></PROPERTIES>',
  );
  const info = licenceState();
  assert.equal(info.state, 'trial');
  assert.equal(info.activated, true, 'trial counts as activated');
  assert.equal(info.source, 'settings');
  assert.equal(info.machine, 'Studio Mac');
});

test('licenceState treats settings "locked" as not activated', () => {
  reset();
  writeFileSync(settingsPath, '<PROPERTIES><VALUE name="bosyn_licence_state" val="locked"/></PROPERTIES>');
  const info = licenceState();
  assert.equal(info.state, 'locked');
  assert.equal(info.activated, false);
});

test('status.json takes precedence over the settings file once the plugin has written "activated"', () => {
  reset();
  // settings says trial (would be activated on its own)...
  writeFileSync(settingsPath, '<PROPERTIES><VALUE name="bosyn_licence_state" val="trial"/></PROPERTIES>');
  // ...but status.json, the fresher signal, says the plugin actually sees it as locked now.
  writeFileSync(statusPath(), JSON.stringify({ version: '0.3.0', activated: false, state: 'locked' }));
  const info = licenceState();
  assert.equal(info.source, 'status.json');
  assert.equal(info.state, 'locked');
  assert.equal(info.activated, false);
});

test('status.json without an "activated" field falls back to the settings file', () => {
  reset();
  writeFileSync(settingsPath, '<PROPERTIES><VALUE name="bosyn_licence_state" val="unlocked"/></PROPERTIES>');
  // an older/partial status.json -- present, but no activated flag written into it yet
  writeFileSync(statusPath(), JSON.stringify({ version: '0.3.0', method: 'MCP' }));
  const info = licenceState();
  assert.equal(info.source, 'settings');
  assert.equal(info.state, 'unlocked');
  assert.equal(info.activated, true);
});

test('BOSYN_LICENCE_STATE overrides both files', () => {
  reset();
  writeFileSync(statusPath(), JSON.stringify({ activated: false, state: 'locked' }));
  process.env.BOSYN_LICENCE_STATE = 'unlocked';
  const info = licenceState();
  assert.equal(info.source, 'settings');
  assert.equal(info.state, 'unlocked');
  assert.equal(info.activated, true);
});

test('BOSYN_LICENCE_STATE with an unrecognised value fails closed as "unknown", not activated', () => {
  reset();
  process.env.BOSYN_LICENCE_STATE = 'definitely-not-a-real-state';
  const info = licenceState();
  assert.equal(info.state, 'unknown');
  assert.equal(info.activated, false);
});

// ---------------------------------------------------------------- the gate, driven end to end
// Same InMemoryTransport pattern as mcpServer.test.ts, to prove the gate is wired into the real
// tool dispatch, not just into licenceState() in isolation.

async function connected() {
  const server = buildServer();
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'licence-test-client', version: '0.0.0' });
  await Promise.all([client.connect(clientTransport), server.connect(serverTransport)]);
  return { client, server };
}

function firstText(result: unknown): unknown {
  const content = (result as { content?: Array<{ type: string; text?: string }> }).content;
  const block = content?.find((c) => c.type === 'text');
  assert.ok(block?.text, 'tool result had no text content block');
  return JSON.parse(block!.text!);
}

test('a gated tool is refused with a clear activation error when the machine is not activated', async () => {
  reset(); // unknown/not activated
  const { client, server } = await connected();
  try {
    const result = await client.callTool({ name: 'search_knowledge', arguments: { query: 'acid' } });
    assert.equal((result as { isError?: boolean }).isError, true);
    const content = (result as { content: Array<{ type: string; text?: string }> }).content;
    const message = content.find((c) => c.type === 'text')?.text ?? '';
    assert.match(message, /not activated on this machine/);
    assert.match(message, /state: unknown/);
    assert.match(message, /boxofsynths\.com\/buy/);
  } finally {
    await client.close();
    await server.close();
  }
});

test('an open tool (get_capabilities) works even when locked, and says so via licence', async () => {
  reset();
  const { client, server } = await connected();
  try {
    const result = await client.callTool({ name: 'get_capabilities', arguments: {} });
    assert.equal((result as { isError?: boolean }).isError, undefined);
    const body = firstText(result) as any;
    assert.equal(body.licence.activated, false);
    assert.equal(body.licence.state, 'unknown');
  } finally {
    await client.close();
    await server.close();
  }
});

test('once activated (env override), a previously-gated tool runs its real handler', async () => {
  reset();
  process.env.BOSYN_LICENCE_STATE = 'unlocked';
  const { client, server } = await connected();
  try {
    const result = await client.callTool({ name: 'search_knowledge', arguments: { query: 'acid 303' } });
    assert.equal((result as { isError?: boolean }).isError, undefined);
    const body = firstText(result) as any;
    assert.ok(Array.isArray(body.results));
  } finally {
    await client.close();
    await server.close();
    reset();
  }
});
