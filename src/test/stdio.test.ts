import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { REPO_ROOT } from '../lib/paths.js';

test('the stdio entry serves the same 25 tools as the HTTP transport', async () => {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [path.join(REPO_ROOT, 'dist', 'stdio.js')],
    // BOSYN_LICENCE_STATE: this suite is about the stdio transport, not the licence gate --
    // without it validate_patch below would come back locked on a machine with no settings
    // file (every CI runner, most dev machines before the plugin build lands).
    env: { ...process.env, BOSYN_BINARY: '/tmp/definitely-not-a-real-bosyn-binary-xyz', BOSYN_LICENCE_STATE: 'unlocked' },
    stderr: 'pipe',
  });
  const client = new Client({ name: 'stdio-test', version: '0.0.0' });
  await client.connect(transport);
  try {
    const { tools } = await client.listTools();
    assert.equal(tools.length, 25);
    assert.ok(tools.some((t) => t.name === 'design_patch'));
    const r = await client.callTool({ name: 'validate_patch', arguments: { patch: { name: 'x', family: 'lead' } } });
    const block = (r as { content: Array<{ type: string; text?: string }> }).content.find((c) => c.type === 'text');
    assert.ok(block?.text && JSON.parse(block.text).valid === true);
  } finally {
    await client.close();
  }
});

// --config is the one thing this entry point prints to stdout, and it has to stay parseable:
// whatever writes the client config (the installer, later) reads the JSON block out of it.
test('--config prints a parseable client config naming this exact install, and exits clean', async () => {
  const { execFile } = await import('node:child_process');
  const { promisify } = await import('node:util');
  const path = await import('node:path');
  const { REPO_ROOT } = await import('../lib/paths.js');

  const entryPoint = path.join(REPO_ROOT, 'dist', 'stdio.js');
  const { stdout } = await promisify(execFile)(process.execPath, [entryPoint, '--config']);

  const start = stdout.indexOf('{');
  const end = stdout.lastIndexOf('}');
  assert.ok(start >= 0 && end > start, `no JSON block in --config output:\n${stdout}`);
  const parsed = JSON.parse(stdout.slice(start, end + 1));

  const entry = parsed.mcpServers['box-of-synths'];
  assert.ok(entry, 'the config names no box-of-synths server');
  assert.equal(entry.args[0], entryPoint, 'the config must point at this install, not a guess');
});

test('--version prints the package version and nothing else', async () => {
  const { execFile } = await import('node:child_process');
  const { promisify } = await import('node:util');
  const path = await import('node:path');
  const { REPO_ROOT } = await import('../lib/paths.js');
  const { serverVersion } = await import('../lib/capabilities.js');

  const { stdout } = await promisify(execFile)(process.execPath, [path.join(REPO_ROOT, 'dist', 'stdio.js'), '--version']);
  assert.equal(stdout.trim(), serverVersion());
});
