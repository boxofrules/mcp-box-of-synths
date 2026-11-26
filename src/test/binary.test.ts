import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, chmodSync, rmSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { binaryStatus, renderPatch, runDesignCrossCheck } from '../lib/binary.js';
import { REAL_BINARY_PATH_FOR_TESTS } from './fixtures.js';

// Deliberately awaits fn() before restoring the env var (rather than `return fn()`),
// so this is safe regardless of exactly when the callee reads process.env -- not
// dependent on it happening before its first internal `await`.
async function withEnv<T>(key: string, value: string | undefined, fn: () => Promise<T> | T): Promise<T> {
  const prev = process.env[key];
  if (value === undefined) delete process.env[key];
  else process.env[key] = value;
  try {
    return await fn();
  } finally {
    if (prev === undefined) delete process.env[key];
    else process.env[key] = prev;
  }
}

function fakeBinDir(): { dir: string; fakeBin: string; cleanup: () => void } {
  const dir = mkdtempSync(path.join(tmpdir(), 'bosyn-fake-bin-'));
  return { dir, fakeBin: path.join(dir, 'BoSynTest'), cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}
function writeScript(file: string, body: string) {
  writeFileSync(file, `#!/bin/sh\n${body}`);
  chmodSync(file, 0o755);
}

test('binaryStatus reports missing for a path that does not exist', async () => {
  await withEnv('BOSYN_BINARY', '/tmp/definitely-not-a-real-bosyn-binary-xyz', async () => {
    const status = await binaryStatus();
    assert.equal(status.exists, false);
    assert.equal(status.configuredVia, 'BOSYN_BINARY');
  });
});

test('renderPatch reports a clear binary_missing error, not a throw, when the binary is absent', async () => {
  const result = await withEnv('BOSYN_BINARY', '/tmp/definitely-not-a-real-bosyn-binary-xyz', () =>
    renderPatch({ name: 'x' }),
  );
  assert.equal(result.ok, false);
  assert.equal(result.error?.type, 'binary_missing');
  assert.match(result.error?.message ?? '', /not found/);
});

test('renderPatch parses a successful --json render, including measurements', async () => {
  const { fakeBin, cleanup } = fakeBinDir();
  writeScript(
    fakeBin,
    'echo \'{"file":"/tmp/fake-out.wav","rows":1,"seconds":2.5,"sample_rate":48000.0,"peak":0.451,"rms":0.124,"peak_dbfs":-6.9,"finite":true,"notes":[48,52,55]}\'\n' +
      'exit 0\n',
  );
  try {
    const result = await withEnv('BOSYN_BINARY', fakeBin, () => renderPatch({ name: 'x' }, { notes: [48, 52, 55], seconds: 2.5 }));
    assert.equal(result.ok, true);
    assert.equal(result.warning, undefined);
    assert.deepEqual(result.measurements, {
      file: '/tmp/fake-out.wav',
      rows: 1,
      seconds: 2.5,
      sampleRate: 48000,
      peak: 0.451,
      rms: 0.124,
      peakDbfs: -6.9,
      finite: true,
      notes: [48, 52, 55],
    });
  } finally {
    cleanup();
  }
});

test('renderPatch reports a bad_argument_or_unreadable_file error on exit code 2, not a crash', async () => {
  const { fakeBin, cleanup } = fakeBinDir();
  writeScript(fakeBin, 'echo "no such file: $2" 1>&2\nexit 2\n');
  try {
    const result = await withEnv('BOSYN_BINARY', fakeBin, () => renderPatch({ name: 'x' }));
    assert.equal(result.ok, false);
    assert.equal(result.error?.type, 'bad_argument_or_unreadable_file');
    assert.match(result.error?.message ?? '', /no such file/);
  } finally {
    cleanup();
  }
});

test('renderPatch treats exit code 1 with finite:true, peak:0 as a successful-but-silent render, with a warning', async () => {
  const { fakeBin, cleanup } = fakeBinDir();
  writeScript(
    fakeBin,
    'echo \'{"file":"/tmp/silent.wav","rows":1,"seconds":4.0,"sample_rate":48000.0,"peak":0.0,"rms":0.0,"peak_dbfs":-1000,"finite":true,"notes":[60,64,67]}\'\n' +
      'exit 1\n',
  );
  try {
    const result = await withEnv('BOSYN_BINARY', fakeBin, () => renderPatch({ name: 'x' }));
    assert.equal(result.ok, true, 'a mechanically successful render, even if silent, is not an error');
    assert.equal(result.measurements?.peak, 0);
    assert.match(result.warning ?? '', /silent/);
  } finally {
    cleanup();
  }
});

test('renderPatch treats exit code 1 with finite:false as ok:true with a non-finite warning (real measurement, worth surfacing)', async () => {
  const { fakeBin, cleanup } = fakeBinDir();
  writeScript(
    fakeBin,
    'echo \'{"file":"/tmp/nan.wav","rows":1,"seconds":4.0,"sample_rate":48000.0,"peak":0.0,"rms":0.0,"peak_dbfs":-1000,"finite":false,"notes":[60]}\'\n' +
      'exit 1\n',
  );
  try {
    const result = await withEnv('BOSYN_BINARY', fakeBin, () => renderPatch({ name: 'x' }));
    assert.equal(result.ok, true);
    assert.equal(result.measurements?.finite, false);
    assert.match(result.warning ?? '', /non-finite/);
  } finally {
    cleanup();
  }
});

test('renderPatch never throws when the binary produces unparseable stdout', async () => {
  const { fakeBin, cleanup } = fakeBinDir();
  writeScript(fakeBin, 'echo "not json at all"\nexit 0\n');
  try {
    const result = await withEnv('BOSYN_BINARY', fakeBin, () => renderPatch({ name: 'x' }));
    assert.equal(result.ok, false);
    assert.equal(result.error?.type, 'unparseable_output');
  } finally {
    cleanup();
  }
});

test('renderPatch passes `seconds` via the explicit --seconds flag (a plain number, no special formatting needed)', async () => {
  const { dir, fakeBin, cleanup } = fakeBinDir();
  const capture = path.join(dir, 'argv.txt');
  writeScript(
    fakeBin,
    `printf '%s\\n' "$@" > "${capture}"\n` +
      'echo \'{"file":"/tmp/x.wav","rows":1,"seconds":3.0,"sample_rate":48000.0,"peak":0.1,"rms":0.01,"peak_dbfs":-20,"finite":true,"notes":[60]}\'\n' +
      'exit 0\n',
  );
  try {
    await withEnv('BOSYN_BINARY', fakeBin, () => renderPatch({ name: 'x' }, { seconds: 3 })); // whole-number input
    const argv = readFileSync(capture, 'utf8').trim().split('\n');
    const flagIdx = argv.indexOf('--seconds');
    assert.ok(flagIdx !== -1, `expected a --seconds flag among ${JSON.stringify(argv)}`);
    assert.equal(argv[flagIdx + 1], '3');
  } finally {
    cleanup();
  }
});

test('renderPatch passes notes via the explicit --notes flag, comma-joined with no spaces, rounded/clamped to MIDI range', async () => {
  const { dir, fakeBin, cleanup } = fakeBinDir();
  const capture = path.join(dir, 'argv.txt');
  writeScript(
    fakeBin,
    `printf '%s\\n' "$@" > "${capture}"\n` +
      'echo \'{"file":"/tmp/x.wav","rows":1,"seconds":4.0,"sample_rate":48000.0,"peak":0.1,"rms":0.01,"peak_dbfs":-20,"finite":true,"notes":[0,60,127]}\'\n' +
      'exit 0\n',
  );
  try {
    await withEnv('BOSYN_BINARY', fakeBin, () => renderPatch({ name: 'x' }, { notes: [-5, 60.4, 999] }));
    const argv = readFileSync(capture, 'utf8').trim().split('\n');
    const flagIdx = argv.indexOf('--notes');
    assert.ok(flagIdx !== -1, `expected a --notes flag among ${JSON.stringify(argv)}`);
    assert.equal(argv[flagIdx + 1], '0,60,127', 'clamped to 0-127, rounded, joined with commas and no spaces');
  } finally {
    cleanup();
  }
});

test('renderPatch reports bad_argument_or_unreadable_file for an argument BoSynTest does not ' +
  'recognise, same as it does for a missing file -- both are exit code 2', async () => {
  const { fakeBin, cleanup } = fakeBinDir();
  writeScript(fakeBin, 'echo \'I do not understand the argument "banana".\' 1>&2\nexit 2\n');
  try {
    const result = await withEnv('BOSYN_BINARY', fakeBin, () => renderPatch({ name: 'x' }));
    assert.equal(result.ok, false);
    assert.equal(result.error?.type, 'bad_argument_or_unreadable_file');
    assert.match(result.error?.message ?? '', /do not understand the argument/);
  } finally {
    cleanup();
  }
});

test('runDesignCrossCheck never throws when the binary is missing', async () => {
  const result = await withEnv('BOSYN_BINARY', '/tmp/definitely-not-a-real-bosyn-binary-xyz', () =>
    runDesignCrossCheck('acid line'),
  );
  assert.equal(result.ok, false);
  assert.equal(result.attempted, false);
});

test('runDesignCrossCheck parses a well-formed fake design summary', async () => {
  const { fakeBin, cleanup } = fakeBinDir();
  writeScript(
    fakeBin,
    'echo "name: Fake Lead"\n' +
      'echo "filter: lp24 cutoff 3500 res 0.75 | glide 60 mono 1 | oscs 1"\n' +
      'echo "chorus: on 1 rate 0.70 Hz depth 3.00 ms"\n',
  );
  try {
    const result = await withEnv('BOSYN_BINARY', fakeBin, () => runDesignCrossCheck('acid line'));
    assert.equal(result.ok, true);
    assert.equal(result.summary?.name, 'Fake Lead');
    assert.equal(result.summary?.filterType, 'lp24');
    assert.equal(result.summary?.cutoffHz, 3500);
    assert.equal(result.summary?.res, 0.75);
    assert.equal(result.summary?.glideMs, 60);
    assert.equal(result.summary?.mono, true);
    assert.equal(result.summary?.oscCount, 1);
    assert.deepEqual(result.summary?.chorus, { on: true, rateHz: 0.7, depthMs: 3 });
  } finally {
    cleanup();
  }
});

test('runDesignCrossCheck reports ok:false, not a throw, when the binary exits non-zero', async () => {
  const { fakeBin, cleanup } = fakeBinDir();
  writeScript(fakeBin, 'exit 2\n');
  try {
    const result = await withEnv('BOSYN_BINARY', fakeBin, () => runDesignCrossCheck('acid line'));
    assert.equal(result.ok, false);
    assert.ok(result.error);
  } finally {
    cleanup();
  }
});

// ---------------------------------------------------------------- real binary, if built

test('against the REAL built BoSynTest (skipped if not present): renders an actual patch to a real, non-silent wav', async (t) => {
  if (!existsSync(REAL_BINARY_PATH_FOR_TESTS)) {
    t.skip(`BoSynTest not built at ${REAL_BINARY_PATH_FOR_TESTS}`);
    return;
  }
  const patch = {
    name: 'Test Tone',
    family: 'lead',
    oscs: [{ wave: 'saw', octave: 0, detune_cents: 0, pw: 0.5, level: 1, unison: 1, unison_detune_cents: 0 }],
    amp_env: { a_ms: 2, d_ms: 100, s: 0.8, r_ms: 100 },
  };
  const result = await withEnv('BOSYN_BINARY', REAL_BINARY_PATH_FOR_TESTS, () =>
    renderPatch(patch, { notes: [48, 52, 55], seconds: 1.5 }),
  );
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.error, undefined);
  assert.ok(result.measurements);
  assert.equal(result.measurements!.finite, true);
  assert.ok(result.measurements!.peak > 0, 'a saw lead at full level should not render silent');
  assert.equal(result.measurements!.seconds, 1.5);
  assert.equal(result.measurements!.sampleRate, 48000);
  assert.deepEqual(result.measurements!.notes, [48, 52, 55]);
  assert.ok(existsSync(result.measurements!.file), 'the wav file BoSynTest reported must actually exist');
});
