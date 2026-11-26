import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { buildServer } from '../lib/mcpServer.js';
import { REAL_BINARY_PATH_FOR_TESTS } from './fixtures.js';

const scratch = mkdtempSync(path.join(tmpdir(), 'bosyn-mcp-e2e-'));
process.env.BOSYN_PRESET_DIR = scratch;
process.env.BOSYN_BINARY = '/tmp/definitely-not-a-real-bosyn-binary-xyz'; // deterministic: binary absent
// This suite is about tool behaviour, not the licence gate (that's licence.test.ts) -- run it
// activated so every tool's real handler runs. licenceState() falls back to status.json/the
// settings file when this is unset, and neither exists on a CI machine, so without this the
// whole suite below would see `locked` and every gated call would return the gate error instead.
process.env.BOSYN_LICENCE_STATE = 'unlocked';
// site.ts's readSettings() ignores BOSYN_LICENCE_STATE and reads the settings file directly,
// so this suite needs its own scratch settings path -- otherwise list_analyses would read
// whatever real settings file exists on the machine running the tests.
process.env.BOSYN_SETTINGS_FILE = path.join(scratch, 'Box of Synths.settings');
test.after(() => {
  delete process.env.BOSYN_PRESET_DIR;
  delete process.env.BOSYN_BINARY;
  delete process.env.BOSYN_LICENCE_STATE;
  delete process.env.BOSYN_SETTINGS_FILE;
  rmSync(scratch, { recursive: true, force: true });
});

async function connected() {
  const server = buildServer();
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test-client', version: '0.0.0' });
  await Promise.all([client.connect(clientTransport), server.connect(serverTransport)]);
  return { client, server };
}

/** Tool results can come back as the standard CallToolResult shape or, per the SDK's
 *  compatibility union type, a couple of other shapes -- this just needs the one we
 *  actually produce (a single text content block of JSON), so it's typed loosely and
 *  asserts at runtime rather than fighting the full result union. */
function firstText(result: unknown): unknown {
  const content = (result as { content?: Array<{ type: string; text?: string }> }).content;
  const block = content?.find((c) => c.type === 'text');
  assert.ok(block?.text, 'tool result had no text content block');
  return JSON.parse(block!.text!);
}

const ALL_TOOL_NAMES = [
  'get_capabilities', 'contract_version',
  'list_params', 'get_schema', 'search_knowledge', 'resolve_identity', 'design_patch', 'render_patch',
  'validate_patch', 'clamp_patch',
  'set_param', 'add_slot', 'remove_slot', 'make_theme', 'list_presets', 'get_preset', 'save_preset',
  'plugin_status', 'plugin_read_requests', 'plugin_load_patch', 'plugin_request_design', 'plugin_set_theme', 'plugin_draw_wave', 'plugin_use_draw_take', 'list_analyses',
];

test('tools/list registers exactly the 25 documented tools', async () => {
  const { client, server } = await connected();
  try {
    const { tools } = await client.listTools();
    const names = tools.map((t) => t.name).sort();
    assert.deepEqual(names, [...ALL_TOOL_NAMES].sort());
  } finally {
    await client.close();
    await server.close();
  }
});

test('every tool can be called with minimal valid arguments and returns well-formed content', async () => {
  const { client, server } = await connected();
  try {
    const caps = firstText(await client.callTool({ name: 'get_capabilities', arguments: {} })) as any;
    assert.equal(caps.contract.schema, 3);
    assert.equal(caps.params.count, 188);
    assert.equal(caps.features.render.available, false, 'BOSYN_BINARY is pointed at nothing for this suite');
    assert.ok(caps.vocabulary.families.includes('pad'));
    assert.ok(caps.workflow.length > 0);

    const contract = firstText(
      await client.callTool({ name: 'contract_version', arguments: { client: 5 } }),
    ) as any;
    assert.equal(contract.compatible, false);
    assert.equal(contract.action, 'upgrade_server');

    const list_params = firstText(await client.callTool({ name: 'list_params', arguments: {} })) as any;
    assert.equal(list_params.count, 188);

    const schema = firstText(await client.callTool({ name: 'get_schema', arguments: {} })) as any;
    assert.deepEqual(schema.properties.schema.enum, [3, 4]);

    const search = firstText(
      await client.callTool({ name: 'search_knowledge', arguments: { query: 'acid 303' } }),
    ) as any;
    assert.ok(Array.isArray(search.results));

    const identity = firstText(
      await client.callTool({ name: 'resolve_identity', arguments: { request: 'that Van Halen Jump sound' } }),
    ) as any;
    assert.equal(identity.matched, true);
    assert.ok(identity.alternatives.iconic.length > 0);

    const designed = firstText(
      await client.callTool({ name: 'design_patch', arguments: { request: 'warm analog pad' } }),
    ) as any;
    assert.equal(designed.patch.schema, 3);
    assert.equal(designed.patch.family, 'pad');
    const patch = designed.patch;

    const rendered = firstText(await client.callTool({ name: 'render_patch', arguments: { patch } })) as any;
    assert.equal(rendered.ok, false);
    assert.equal(rendered.error.type, 'binary_missing');

    const validated = firstText(await client.callTool({ name: 'validate_patch', arguments: { patch } })) as any;
    assert.equal(validated.valid, true);

    const clamped = firstText(
      await client.callTool({
        name: 'clamp_patch',
        arguments: { patch: { filter: { cutoff_hz: 40000 }, bogus_field: 1 } },
      }),
    ) as any;
    assert.equal(clamped.ok, true);
    assert.equal(clamped.changed, true);
    const cutoffChange = clamped.changes.find((c: any) => c.path === 'filter.cutoff_hz');
    assert.ok(cutoffChange, JSON.stringify(clamped.changes));
    assert.equal(cutoffChange.action, 'clamped');
    assert.equal(cutoffChange.from, 40000);
    assert.ok(cutoffChange.to <= 18000);
    assert.ok(!clamped.changes.some((c: any) => c.path === 'bogus_field'), 'a carried-through key is not reported');
    assert.equal(clamped.patch.bogus_field, 1);

    const afterSet = firstText(
      await client.callTool({ name: 'set_param', arguments: { patch, id: 'filter.cutoff_hz', value: 500 } }),
    ) as any;
    assert.equal(afterSet.ok, true);
    assert.equal(afterSet.patch.filter.cutoff_hz, 500);

    const afterSlot = firstText(
      await client.callTool({ name: 'add_slot', arguments: { patch, param: 'filter.res', label: 'RES' } }),
    ) as any;
    assert.equal(afterSlot.patch.slots.length, 1);

    const afterRemove = firstText(
      await client.callTool({
        name: 'remove_slot',
        arguments: { patch: afterSlot.patch, param: 'filter.res' },
      }),
    ) as any;
    assert.equal(afterRemove.removed, 1);

    const theme = firstText(
      await client.callTool({ name: 'make_theme', arguments: { colors: { accent: '#ff0000' } } }),
    ) as any;
    assert.equal(theme.theme.accent, '#ffff0000');

    const emptyList = firstText(await client.callTool({ name: 'list_presets', arguments: {} })) as any;
    assert.deepEqual(emptyList.presets, []);

    const saved = firstText(
      await client.callTool({ name: 'save_preset', arguments: { patch, name: 'E2E Test Pad' } }),
    ) as any;
    assert.equal(saved.saved, true);

    const gotten = firstText(
      await client.callTool({ name: 'get_preset', arguments: { name: 'E2E Test Pad' } }),
    ) as any;
    assert.equal(gotten.found, true);
    assert.equal(gotten.patch.name, 'E2E Test Pad');

    const listedAfterSave = firstText(await client.callTool({ name: 'list_presets', arguments: {} })) as any;
    assert.equal(listedAfterSave.presets.length, 1);
  } finally {
    await client.close();
    await server.close();
  }
});

test('unknown tool arguments are handled gracefully, not as a server crash', async () => {
  const { client, server } = await connected();
  try {
    const result = await client.callTool({ name: 'set_param', arguments: { patch: {}, id: 'not.a.param', value: 1 } });
    const body = firstText(result as any) as any;
    assert.equal(body.ok, false);
    assert.match(body.error, /Unknown param id/);
  } finally {
    await client.close();
    await server.close();
  }
});

test('the server-card resource on disk names every registered tool', async () => {
  const { readFileSync } = await import('node:fs');
  const { SERVER_CARD_PATH } = await import('../lib/paths.js');
  const card = JSON.parse(readFileSync(SERVER_CARD_PATH, 'utf8'));
  const cardNames = card.tools.map((t: any) => t.name).sort();
  assert.deepEqual(cardNames, [...ALL_TOOL_NAMES].sort());
});

test('render_patch against the REAL built BoSynTest (skipped if not present): a full ' +
  'design_patch -> render_patch round trip through the actual MCP protocol layer', async (t) => {
  if (!existsSync(REAL_BINARY_PATH_FOR_TESTS)) {
    t.skip(`BoSynTest not built at ${REAL_BINARY_PATH_FOR_TESTS}`);
    return;
  }
  const prevBinary = process.env.BOSYN_BINARY;
  process.env.BOSYN_BINARY = REAL_BINARY_PATH_FOR_TESTS;
  const { client, server } = await connected();
  try {
    const designed = firstText(
      await client.callTool({ name: 'design_patch', arguments: { request: 'bright supersaw lead' } }),
    ) as any;
    const rendered = firstText(
      await client.callTool({
        name: 'render_patch',
        arguments: { patch: designed.patch, notes: [48, 52, 55], seconds: 1.5 },
      }),
    ) as any;
    assert.equal(rendered.ok, true, JSON.stringify(rendered));
    assert.equal(rendered.measurements.finite, true);
    assert.ok(rendered.measurements.peak > 0, 'a bright supersaw lead should not render silent');
    assert.equal(rendered.measurements.seconds, 1.5);
    assert.deepEqual(rendered.measurements.notes, [48, 52, 55]);
    assert.ok(existsSync(rendered.measurements.file));
  } finally {
    await client.close();
    await server.close();
    if (prevBinary === undefined) delete process.env.BOSYN_BINARY;
    else process.env.BOSYN_BINARY = prevBinary;
  }
});

// Nothing out of range should reach the library or the plugin's Inbox. The engine clamps at
// the point of use (SynthEngine.h's SVF::process and friends), so this is not about audio
// safety -- it is so the file on disk, the dials the player sees and what the engine actually
// does all agree, instead of a hand-written 40 kHz cutoff sitting in a preset for ever.
test('save_preset clamps on the way in, and says what it moved', async () => {
  const { client, server } = await connected();
  try {
    const saved = firstText(
      await client.callTool({
        name: 'save_preset',
        arguments: { patch: { family: 'lead', filter: { cutoff_hz: 40000, res: 40 } }, name: 'Clamp On Save' },
      }),
    ) as any;
    assert.equal(saved.saved, true);
    assert.ok(saved.clamped?.some((c: any) => c.path === 'filter.cutoff_hz'), JSON.stringify(saved.clamped));

    // and the file on disk really holds the clamped value, not the one that was asked for
    const back = firstText(await client.callTool({ name: 'get_preset', arguments: { name: 'Clamp On Save' } })) as any;
    assert.ok(back.patch.filter.cutoff_hz <= 18000, `library holds ${back.patch.filter.cutoff_hz}`);
    assert.ok(back.patch.filter.res <= 0.98, `library holds res ${back.patch.filter.res}`);
  } finally {
    await client.close();
    await server.close();
  }
});

test('plugin_load_patch clamps before the patch lands in the Inbox', async () => {
  const { readFileSync } = await import('node:fs');
  const { client, server } = await connected();
  try {
    const dropped = firstText(
      await client.callTool({
        name: 'plugin_load_patch',
        arguments: { patch: { family: 'bass', filter: { cutoff_hz: 40000 } }, note: 'clamp test' },
      }),
    ) as any;
    assert.equal(dropped.ok, true);
    assert.ok(dropped.clamped?.some((c: any) => c.path === 'filter.cutoff_hz'), JSON.stringify(dropped.clamped));

    const written = JSON.parse(readFileSync(dropped.file, 'utf8'));
    assert.ok(written.patch.filter.cutoff_hz <= 18000, `Inbox holds ${written.patch.filter.cutoff_hz}`);
  } finally {
    await client.close();
    await server.close();
  }
});

test('plugin_request_design writes analysis_run into the Inbox request file when given, and omits it otherwise', async () => {
  const { readFileSync } = await import('node:fs');
  const { client, server } = await connected();
  try {
    const withRun = firstText(
      await client.callTool({
        name: 'plugin_request_design',
        arguments: { request: 'match this recording', analysis_run: 'run-uuid-e2e-1' },
      }),
    ) as any;
    assert.equal(withRun.ok, true);
    const writtenWithRun = JSON.parse(readFileSync(withRun.file, 'utf8'));
    assert.equal(writtenWithRun.request, 'match this recording');
    assert.equal(writtenWithRun.analysis_run, 'run-uuid-e2e-1');

    const withoutRun = firstText(
      await client.callTool({ name: 'plugin_request_design', arguments: { request: 'no recording' } }),
    ) as any;
    const writtenWithoutRun = JSON.parse(readFileSync(withoutRun.file, 'utf8'));
    assert.equal('analysis_run' in writtenWithoutRun, false);
  } finally {
    await client.close();
    await server.close();
  }
});

test('plugin_set_theme drops a *.theme.json in the Inbox with only the fields given, and refuses an empty call', async () => {
  const { readFileSync } = await import('node:fs');
  const { client, server } = await connected();
  try {
    const byId = firstText(
      await client.callTool({ name: 'plugin_set_theme', arguments: { id: 'dusk', appearance: 'dark' } }),
    ) as any;
    assert.equal(byId.ok, true);
    assert.ok(byId.file.endsWith('agent.theme.json'));
    const writtenById = JSON.parse(readFileSync(byId.file, 'utf8'));
    assert.deepEqual(writtenById, { id: 'dusk', appearance: 'dark' });

    const built = firstText(
      await client.callTool({ name: 'make_theme', arguments: { id: 'ember', colors: { accent: '#ff8800' } } }),
    ) as any;
    const installed = firstText(
      await client.callTool({ name: 'plugin_set_theme', arguments: { theme: built.theme } }),
    ) as any;
    assert.equal(installed.ok, true);
    const writtenTheme = JSON.parse(readFileSync(installed.file, 'utf8'));
    assert.equal(writtenTheme.theme.id, 'ember');
    assert.equal(writtenTheme.theme.accent, '#ffff8800');
    assert.equal('id' in writtenTheme, false);
    assert.equal('appearance' in writtenTheme, false);

    const empty = firstText(await client.callTool({ name: 'plugin_set_theme', arguments: {} })) as any;
    assert.equal(empty.ok, false);
  } finally {
    await client.close();
    await server.close();
  }
});

test('list_analyses reports a clear no_token error when no site token is configured', async () => {
  const { client, server } = await connected();
  try {
    const result = firstText(await client.callTool({ name: 'list_analyses', arguments: {} })) as any;
    assert.equal(result.ok, false);
    assert.equal(result.error.type, 'no_token');

    const caps = firstText(await client.callTool({ name: 'get_capabilities', arguments: {} })) as any;
    assert.equal(caps.features.analyses.available, false);
  } finally {
    await client.close();
    await server.close();
  }
});

test('design_patch output needs no clamping: the designer builds from records, in range', async () => {
  const { client, server } = await connected();
  try {
    for (const request of ['warm analog pad', 'acid 303 line', 'supersaw trance lead', 'that Van Halen Jump sound']) {
      const out = firstText(await client.callTool({ name: 'design_patch', arguments: { request } })) as any;
      assert.equal(out.clamped, undefined, `${request} produced out-of-range values: ${JSON.stringify(out.clamped)}`);
    }
  } finally {
    await client.close();
    await server.close();
  }
});

test('plugin_draw_wave wants exactly one of samples or shape; plugin_use_draw_take refuses an unknown id', async () => {
  const { client, server } = await connected();
  try {
    const neither = firstText(await client.callTool({ name: 'plugin_draw_wave', arguments: {} })) as any;
    assert.equal(neither.ok, false);
    const both = firstText(
      await client.callTool({ name: 'plugin_draw_wave', arguments: { shape: 'sine', samples: [0, 0, 0, 0, 0, 0, 0, 0] } }),
    ) as any;
    assert.equal(both.ok, false);
    const unknown = firstText(await client.callTool({ name: 'plugin_use_draw_take', arguments: { id: 'draw-ffffffffff', take: 1 } })) as any;
    assert.equal(unknown.ok, false);
    assert.equal(unknown.error.type, 'unknown_id');
    const bad = firstText(await client.callTool({ name: 'plugin_use_draw_take', arguments: { id: '../x', take: 1 } })) as any;
    assert.equal(bad.error.type, 'bad_id');
  } finally {
    await client.close();
    await server.close();
  }
});
