import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readdirSync, readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const scratch = mkdtempSync(path.join(tmpdir(), 'bosyn-plugin-'));
process.env.BOSYN_PRESET_DIR = scratch;
const { loadPatchIntoPlugin, requestDesign, pluginStatus, readRequests, inboxDir, outboxDir, statusPath } = await import('../lib/plugin.js');

test.after(() => { delete process.env.BOSYN_PRESET_DIR; rmSync(scratch, { recursive: true, force: true }); });

test('loading a patch and requesting a design land as whole files in the Inbox', () => {
  const p = loadPatchIntoPlugin({ schema: 2, name: 'Test', family: 'lead' }, 'abc-123', 'went warm');
  assert.ok(p.file.endsWith('agent.patch.json'));
  const r = requestDesign('warm pad');
  assert.ok(r.file.endsWith('agent.request.json'));
  const names = readdirSync(inboxDir());
  assert.equal(names.length, 2);
  assert.ok(names.every((n) => n.endsWith('.json')), 'no half-written .part files left behind');
  const body = JSON.parse(readFileSync(p.file, 'utf8'));
  assert.equal(body.patch.name, 'Test');
  assert.equal(body.answers, 'abc-123');
  assert.equal(body.note, 'went warm');
  assert.equal(JSON.parse(readFileSync(r.file, 'utf8')).request, 'warm pad');
});

test('requestDesign writes analysis_run alongside request when given, and omits it entirely when not', () => {
  const withRun = requestDesign('aim at that recording', 'run-uuid-123');
  const bodyWithRun = JSON.parse(readFileSync(withRun.file, 'utf8'));
  assert.equal(bodyWithRun.request, 'aim at that recording');
  assert.equal(bodyWithRun.analysis_run, 'run-uuid-123');

  const withoutRun = requestDesign('no recording this time');
  const bodyWithoutRun = JSON.parse(readFileSync(withoutRun.file, 'utf8'));
  assert.equal(bodyWithoutRun.request, 'no recording this time');
  assert.equal('analysis_run' in bodyWithoutRun, false, 'analysis_run must not appear when not given');
});

test("the player's Outbox requests read back oldest first, and an empty or missing Outbox is fine", () => {
  assert.deepEqual(readRequests(), []);
  mkdirSync(outboxDir(), { recursive: true });
  writeFileSync(path.join(outboxDir(), 'b-2.request.json'), JSON.stringify({ id: 'b-2', request: 'second', revision: true, row: 0, patch: { name: 'x' }, standing: '', at: '2026-09-06T00:00:02Z' }));
  writeFileSync(path.join(outboxDir(), 'a-1.request.json'), JSON.stringify({ id: 'a-1', request: 'first', revision: false, row: 0, patch: { name: 'x' }, standing: 'dark', at: '2026-09-06T00:00:01Z' }));
  const reqs = readRequests();
  assert.deepEqual(reqs.map((q) => q.id), ['a-1', 'b-2']);
  assert.equal(reqs[0].standing, 'dark');
  assert.equal(reqs[1].revision, true);
});

test("status reads the plugin's status.json and says when there is none or it is stale", () => {
  assert.equal(pluginStatus().running, false);
  assert.equal(existsSync(statusPath()), false);
  writeFileSync(statusPath(), JSON.stringify({ version: '0.2.0', method: 'MCP (an agent on this machine)', agent_mode: true, pending_requests: ['a-1'] }));
  const s = pluginStatus();
  assert.equal(s.running, true);
  assert.equal((s.status as { agent_mode: boolean }).agent_mode, true);
});

// ---------------------------------------------------------------- drawn waves
const { drawWave, readDrawResult, useDrawTake, shapeToSamples, NAMED_SHAPES } = await import('../lib/plugin.js');

/** Stands in for the app: when an agent.draw.json shows up in the Inbox, answer it in the Outbox. */
async function fakeApp(answer: (req: { id: string }) => unknown): Promise<void> {
  const seen = new Set(existsSync(inboxDir()) ? drawFiles() : []);
  for (let i = 0; i < 200; i++) {
    // Only a drawing that arrives after this call: earlier tests leave theirs in the Inbox.
    const fresh = existsSync(inboxDir()) ? drawFiles().find((n) => !seen.has(n)) : undefined;
    const req = fresh ? JSON.parse(readFileSync(path.join(inboxDir(), fresh), 'utf8')) : undefined;
    if (req) {
      mkdirSync(outboxDir(), { recursive: true });
      writeFileSync(path.join(outboxDir(), `${req.id}.draw.json`), JSON.stringify(answer(req)));
      return;
    }
    await new Promise((r) => setTimeout(r, 10));
  }
}

const twoTakes = (req: { id: string }) => ({
  id: req.id, shape: 'a soft round wave',
  takes: [
    { take: 1, name: 'Round', how: 'additive', error_db: -31.5, file: 'a.json', applied: true, patch: { name: 'Round', family: 'lead' } },
    { take: 2, name: 'Edge', how: 'wavetable', error_db: -24, file: 'b.json', applied: false, patch: { name: 'Edge', family: 'lead' } },
  ],
  note: 'ok',
});

function drawFiles(): string[] { return readdirSync(inboxDir()).filter((n) => n.endsWith('agent.draw.json')); }

test('shapeToSamples gives one cycle of each named shape, in range, of the asked length', () => {
  for (const shape of NAMED_SHAPES) {
    const s = shapeToSamples(shape);
    assert.equal(s.length, 256, shape);
    assert.ok(s.every((v) => Number.isFinite(v) && v >= -1 && v <= 1), shape);
    assert.ok(Math.max(...s) > 0.9 && Math.min(...s) < -0.9, `${shape} uses the range`);
  }
  assert.equal(shapeToSamples('sine', 64).length, 64);
  assert.equal(shapeToSamples('pulse', 100).filter((v) => v === 1).length, 10, 'pulse is 10% wide');
  assert.equal(shapeToSamples('saw', 1).length, 8, 'too few points are raised to the minimum');
});

test('drawWave refuses wrong lengths and non-finite numbers without writing anything', async () => {
  const before = drawFiles().length;
  const short = await drawWave([0, 1, 0]);
  assert.equal(short.ok, false);
  assert.match((short as any).error.message, /8 to 4096/);
  const long = await drawWave(new Array(5000).fill(0));
  assert.equal(long.ok, false);
  const nan = await drawWave([0, 0, 0, NaN, 0, 0, 0, 0]);
  assert.equal(nan.ok, false);
  assert.match((nan as any).error.message, /samples\[3\]/);
  assert.equal(drawFiles().length, before);
});

test('drawWave drops the Inbox file, clamps values and takes, and returns takes without patches', async () => {
  const app = fakeApp(twoTakes);
  const r = await drawWave([0, 2, -5, 0.5, 0, 0, 0, 0], 9, 'woody', { timeoutMs: 3000, pollMs: 20 });
  await app;
  assert.equal(r.ok, true);
  const ok = r as Extract<typeof r, { ok: true }>;
  assert.match(ok.id, /^draw-[0-9a-f]{10}$/);
  assert.equal(ok.shape, 'a soft round wave');
  assert.equal(ok.takes.length, 2);
  assert.deepEqual(Object.keys(ok.takes[0]).sort(), ['applied', 'error_db', 'how', 'name', 'take']);
  assert.equal(JSON.stringify(r).includes('"patch"'), false);

  const sent = drawFiles().map((n) => JSON.parse(readFileSync(path.join(inboxDir(), n), 'utf8'))).find((q) => q.id === ok.id);
  assert.ok(sent, 'the drawing is in the Inbox');
  assert.deepEqual(sent.samples.slice(0, 3), [0, 1, -1], 'out of range values are clamped, not refused');
  assert.equal(sent.takes, 4, 'takes clamped to 4');
  assert.equal(sent.words, 'woody');
  assert.ok(existsSync(path.join(outboxDir(), `${ok.id}.draw.json`)), 'the Outbox file stays for plugin_use_draw_take');
});

test('drawWave reports waiting: true when the app does not answer in time', async () => {
  const r = await drawWave(shapeToSamples('sine', 16), 1, undefined, { timeoutMs: 120, pollMs: 20 });
  assert.equal(r.ok, false);
  assert.equal((r as any).waiting, true);
  assert.match((r as any).id, /^draw-/);
  assert.match((r as any).note, /plugin_use_draw_take/);
});

test("an app refusal comes back as an error, not as takes", async () => {
  const app = fakeApp((req) => ({ id: req.id, error: 'the wave is flat' }));
  const r = await drawWave(shapeToSamples('saw', 16), 1, undefined, { timeoutMs: 3000, pollMs: 20 });
  await app;
  assert.equal(r.ok, false);
  assert.equal((r as any).error.message, 'the wave is flat');
});

test('useDrawTake loads that take\'s patch into the Inbox and rejects bad ids and unknown takes', async () => {
  const app = fakeApp(twoTakes);
  const r = (await drawWave(shapeToSamples('triangle', 32), 2, undefined, { timeoutMs: 3000, pollMs: 20 })) as any;
  await app;
  const used = useDrawTake(r.id, 2);
  assert.equal(used.ok, true);
  const body = JSON.parse(readFileSync((used as any).file, 'utf8'));
  assert.equal(body.patch.name, 'Edge');
  assert.equal(body.note, 'drawn take 2: wavetable');

  const missingTake = useDrawTake(r.id, 4);
  assert.equal(missingTake.ok, false);
  assert.equal((missingTake as any).error.type, 'unknown_take');
  assert.equal((useDrawTake('draw-0000000000', 1) as any).error.type, 'unknown_id');
  for (const bad of ['../x', '..', 'a/b/c/d/e/f', 'short', 'x'.repeat(41), 'abc.def.json']) {
    assert.equal((useDrawTake(bad, 1) as any).error.type, 'bad_id', bad);
    assert.equal((readDrawResult(bad) as any).error.type, 'bad_id', bad);
  }
});
