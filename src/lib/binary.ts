// Integration with the plugin repo's console tool (tools/test.cpp, built as
// BoSynTest).
//
//  * `BoSynTest design "<request>"` does NOT print JSON. It prints three fixed
//    human-readable summary lines (name / filter+glide+mono+oscs / chorus). It's
//    useful as a best-effort cross-check against the JS designer (designer.ts), but
//    it cannot be design_patch's source of a *complete* patch -- so design_patch
//    uses the JS designer as its primary implementation and treats the binary as
//    optional corroboration. See runDesignCrossCheck().
//  * `BoSynTest render <patch-or-rack.json> <out.wav> [--notes 48,52,55]
//    [--seconds 3] [--json]` (added 4 Sep 2026, after this repo first flagged plain
//    `BoSynTest <out.wav>` as a fixed smoke test with no way to render an arbitrary
//    patch) DOES render an arbitrary caller-supplied patch or rack, and --json gives
//    real measurements (peak/rms/dbfs/finite) without needing to decode the wav
//    ourselves. See renderPatch(). `--notes`/`--seconds` (or `--notes=`/`--seconds=`)
//    are the documented, unambiguous interface -- renderPatch() always uses them.
//    (Earlier the binary took bare positional args, and a bare integer was
//    ambiguous between "a note" and "a duration"; that's been fixed upstream by
//    making the flags the primary interface, so it's no longer a concern here.) An
//    argument this parser doesn't recognise exits 2 with a message on stderr, which
//    renderPatch() surfaces as error.type "bad_argument_or_unreadable_file" -- same
//    as a missing/unparseable patch file, since the binary uses exit 2 for both.
import { access, constants as fsConstants, mkdtemp, writeFile } from 'node:fs/promises';
import { execFile, type ExecFileException } from 'node:child_process';
import { promisify } from 'node:util';
import os from 'node:os';
import path from 'node:path';
import { bosynBinaryPath } from './paths.js';

const execFileAsync = promisify(execFile);

export interface BinaryStatus {
  path: string;
  configuredVia: 'BOSYN_BINARY' | 'default';
  exists: boolean;
}

export async function binaryStatus(): Promise<BinaryStatus> {
  const p = bosynBinaryPath();
  let exists = false;
  try {
    await access(p, fsConstants.X_OK);
    exists = true;
  } catch {
    exists = false;
  }
  return { path: p, configuredVia: process.env.BOSYN_BINARY ? 'BOSYN_BINARY' : 'default', exists };
}

export interface NativeDesignSummary {
  name?: string;
  filterType?: string;
  cutoffHz?: number;
  res?: number;
  glideMs?: number;
  mono?: boolean;
  oscCount?: number;
  chorus?: { on: boolean; rateHz: number; depthMs: number };
}

export interface DesignCrossCheck {
  attempted: boolean;
  binaryPath: string;
  ok: boolean;
  summary?: NativeDesignSummary;
  raw?: string;
  error?: string;
}

const NAME_RE = /^name:\s*(.*)$/m;
const FILTER_RE = /^filter:\s*(\S+)\s+cutoff\s+(-?\d+(?:\.\d+)?)\s+res\s+(-?\d+(?:\.\d+)?)\s+\|\s+glide\s+(-?\d+(?:\.\d+)?)\s+mono\s+(\d)\s+\|\s+oscs\s+(\d+)/m;
const CHORUS_RE = /^chorus:\s*on\s+(\d)\s+rate\s+(-?\d+(?:\.\d+)?)\s+Hz\s+depth\s+(-?\d+(?:\.\d+)?)\s+ms/m;

function parseDesignStdout(stdout: string): NativeDesignSummary {
  const summary: NativeDesignSummary = {};
  const nameM = NAME_RE.exec(stdout);
  if (nameM) summary.name = nameM[1].trim();
  const filterM = FILTER_RE.exec(stdout);
  if (filterM) {
    summary.filterType = filterM[1];
    summary.cutoffHz = Number(filterM[2]);
    summary.res = Number(filterM[3]);
    summary.glideMs = Number(filterM[4]);
    summary.mono = filterM[5] !== '0';
    summary.oscCount = Number(filterM[6]);
  }
  const chorusM = CHORUS_RE.exec(stdout);
  if (chorusM) {
    summary.chorus = { on: chorusM[1] !== '0', rateHz: Number(chorusM[2]), depthMs: Number(chorusM[3]) };
  }
  return summary;
}

/** Best-effort: run `BoSynTest design "<request>"` and parse its 3 summary lines, to
 *  corroborate the JS designer's output. Never throws -- a missing binary, a spawn
 *  failure or unparsable output just yields `ok: false` with a reason. */
export async function runDesignCrossCheck(request: string, timeoutMs = 5000): Promise<DesignCrossCheck> {
  const status = await binaryStatus();
  if (!status.exists) {
    return { attempted: false, binaryPath: status.path, ok: false, error: 'binary not found (see design_patch\'s nativeCheck for the resolved path)' };
  }
  try {
    const { stdout } = await execFileAsync(status.path, ['design', request], { timeout: timeoutMs, maxBuffer: 1_000_000 });
    return { attempted: true, binaryPath: status.path, ok: true, summary: parseDesignStdout(stdout), raw: stdout.trim() };
  } catch (err) {
    return { attempted: true, binaryPath: status.path, ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

// ---------------------------------------------------------------- render_patch

/** Runs bin/args to completion and reports {code, stdout, stderr} for ANY exit code
 *  (including non-zero) rather than rejecting -- BoSynTest's render mode uses exit
 *  code 1 for a legitimate, still-measured "finite but silent" result, not just for
 *  errors, and we need stdout either way. Only a genuine spawn failure (binary
 *  missing, not executable, timeout-killed) resolves with `spawnError` set instead of
 *  a numeric `code`. Never rejects. */
function runCapture(
  bin: string,
  args: string[],
  opts: { timeoutMs: number; maxBuffer: number },
): Promise<{ code: number | null; stdout: string; stderr: string; spawnError?: Error }> {
  return new Promise((resolve) => {
    execFile(bin, args, { timeout: opts.timeoutMs, maxBuffer: opts.maxBuffer }, (error, stdout, stderr) => {
      const exitCode = (error as ExecFileException | null)?.code;
      if (error && typeof exitCode !== 'number') {
        // spawn failure, or killed by timeout/signal -- not a normal exit code
        resolve({ code: null, stdout: stdout?.toString() ?? '', stderr: stderr?.toString() ?? '', spawnError: error });
        return;
      }
      resolve({ code: typeof exitCode === 'number' ? exitCode : 0, stdout: stdout?.toString() ?? '', stderr: stderr?.toString() ?? '' });
    });
  });
}

const MIDI_NOTE_MIN = 0;
const MIDI_NOTE_MAX = 127;
const RENDER_SECONDS_MIN = 0.25;
const RENDER_SECONDS_MAX = 60;

export interface RenderPatchOptions {
  /** MIDI note numbers to sound together (a chord). Default (the binary's own):
   *  60,64,67, a C major triad. */
  notes?: number[];
  /** Render duration in seconds, clamped 0.25-60 by the binary; the note(s) are held
   *  for the first 65% of it. Default (the binary's own): 4. */
  seconds?: number;
}

export interface RenderMeasurements {
  file: string;
  rows: number;
  seconds: number;
  sampleRate: number;
  peak: number;
  rms: number;
  peakDbfs: number;
  finite: boolean;
  notes: number[];
}

export interface RenderPatchResult {
  ok: boolean;
  measurements?: RenderMeasurements;
  /** Set when the render technically succeeded (a file + measurements came back) but
   *  they're worth a second look -- non-finite samples, or genuine silence. */
  warning?: string;
  error?: { type: string; message: string; binaryPath: string; configuredVia: 'BOSYN_BINARY' | 'default' };
}

/** Renders `patch` (a bare patch or a whole rack -- BoSynTest's render mode accepts
 *  either, via Rack::fromPatchOrRack) to a fresh temp WAV via `BoSynTest render
 *  <patch.json> <out.wav> [notes] [seconds] --json`, and returns the file path plus
 *  the binary's own measurements. Never throws: a missing binary, a bad/unreadable
 *  patch file (BoSynTest exit 2), or unparseable output all come back as a clear
 *  structured `error`, never a crash. */
export async function renderPatch(patch: unknown, opts: RenderPatchOptions = {}): Promise<RenderPatchResult> {
  const status = await binaryStatus();
  if (!status.exists) {
    return {
      ok: false,
      error: {
        type: 'binary_missing',
        message: `BoSynTest was not found at ${status.path}. Set BOSYN_BINARY to a built copy (cmake --build build in inst-box-of-synths).`,
        binaryPath: status.path,
        configuredVia: status.configuredVia,
      },
    };
  }

  let workDir: string;
  try {
    workDir = await mkdtemp(path.join(os.tmpdir(), 'bosyn-render-'));
  } catch (err) {
    return {
      ok: false,
      error: {
        type: 'tempdir_failed',
        message: `Could not create a scratch directory to render into: ${err instanceof Error ? err.message : String(err)}`,
        binaryPath: status.path,
        configuredVia: status.configuredVia,
      },
    };
  }
  const patchFile = path.join(workDir, 'patch.json');
  const outFile = path.join(workDir, 'out.wav');
  try {
    await writeFile(patchFile, JSON.stringify(patch ?? {}, null, 2));
  } catch (err) {
    return {
      ok: false,
      error: {
        type: 'write_failed',
        message: `Could not write the patch to render: ${err instanceof Error ? err.message : String(err)}`,
        binaryPath: status.path,
        configuredVia: status.configuredVia,
      },
    };
  }

  const args = ['render', patchFile, outFile];
  if (opts.notes && opts.notes.length) {
    args.push('--notes', opts.notes.map((n) => Math.round(clampNum(n, MIDI_NOTE_MIN, MIDI_NOTE_MAX))).join(','));
  }
  if (opts.seconds !== undefined) {
    args.push('--seconds', String(clampNum(opts.seconds, RENDER_SECONDS_MIN, RENDER_SECONDS_MAX)));
  }
  args.push('--json');

  const { code, stdout, stderr, spawnError } = await runCapture(status.path, args, {
    timeoutMs: 30_000,
    maxBuffer: 10_000_000,
  });

  if (spawnError) {
    return {
      ok: false,
      error: { type: 'spawn_failed', message: spawnError.message, binaryPath: status.path, configuredVia: status.configuredVia },
    };
  }
  if (code === 2) {
    return {
      ok: false,
      error: {
        type: 'bad_argument_or_unreadable_file',
        message: stderr.trim() || 'BoSynTest exited 2 (bad argument, or the patch file could not be read/parsed as JSON).',
        binaryPath: status.path,
        configuredVia: status.configuredVia,
      },
    };
  }

  // code is 0 (finite + non-silent) or 1 (finite-but-silent, or non-finite) -- both
  // still printed a --json measurement line; parse it either way.
  const lastLine = stdout.trim().split('\n').filter(Boolean).pop() ?? '';
  let parsed: any;
  try {
    parsed = JSON.parse(lastLine);
  } catch (err) {
    return {
      ok: false,
      error: {
        type: 'unparseable_output',
        message: `BoSynTest's --json output could not be parsed (${err instanceof Error ? err.message : String(err)}). stdout: ${stdout.slice(0, 500)}`,
        binaryPath: status.path,
        configuredVia: status.configuredVia,
      },
    };
  }

  const measurements: RenderMeasurements = {
    file: String(parsed.file ?? outFile),
    rows: Number(parsed.rows ?? 0),
    seconds: Number(parsed.seconds ?? 0),
    sampleRate: Number(parsed.sample_rate ?? 0),
    peak: Number(parsed.peak ?? 0),
    rms: Number(parsed.rms ?? 0),
    peakDbfs: Number(parsed.peak_dbfs ?? -Infinity),
    finite: Boolean(parsed.finite),
    notes: Array.isArray(parsed.notes) ? parsed.notes.map(Number) : [],
  };

  let warning: string | undefined;
  if (!measurements.finite) warning = 'The rendered audio contains non-finite (NaN/Inf) samples.';
  else if (measurements.peak <= 0) warning = 'The rendered audio is silent (peak 0) -- check the patch\'s oscillator/sub levels and envelopes.';

  return { ok: true, measurements, ...(warning ? { warning } : {}) };
}

function clampNum(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}
