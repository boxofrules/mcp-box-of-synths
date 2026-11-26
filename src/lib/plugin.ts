import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { presetLibraryDir } from './paths.js';

// The running plugin's door (inst-box-of-synths, PluginProcessor::pollInbox). The plugin watches
// <library>/Inbox every two seconds and writes <library>/status.json whenever its state changes:
//   *.patch.json    -> lands on the synth as one undo step ({ "patch": {...}, "answers": "<id>", "note": "..." })
//   *.request.json  -> { "request": "..." } runs the designer, as if typed into the chat
//   *.draw.json     -> { id, samples, takes, words } the app's own matcher recreates a drawn wave (no AI, free)
//                      and answers in <library>/Outbox/<id>.draw.json
// When the player picks MCP as the method (James, 6 Sep), every request they type goes to
// <library>/Outbox as <id>.request.json (request, revision, the current patch, their standing note);
// the agent reads them here, designs, and answers with plugin_load_patch { answers: id }.
// No sockets: files, whole or not at all.

export function inboxDir(): string { return path.join(presetLibraryDir(), 'Inbox'); }
export function outboxDir(): string { return path.join(presetLibraryDir(), 'Outbox'); }
export function statusPath(): string { return path.join(presetLibraryDir(), 'status.json'); }

function dropInInbox(name: string, body: unknown): string {
  const dir = inboxDir();
  fs.mkdirSync(dir, { recursive: true });
  const stamp = Date.now().toString(36);
  const file = path.join(dir, `${stamp}-${name}`);
  const tmp = `${file}.part`;
  fs.writeFileSync(tmp, JSON.stringify(body, null, 2));
  fs.renameSync(tmp, file);   // the plugin only reads *.json, so a half-written file is never seen
  return file;
}

export function loadPatchIntoPlugin(patch: unknown, answers?: string, note?: string): { ok: boolean; file: string } {
  const body: Record<string, unknown> = { patch };
  if (answers) body.answers = answers;
  if (note) body.note = note;
  return { ok: true, file: dropInInbox('agent.patch.json', body) };
}

/** `analysisRun` (James, 9 Sep 2026): an optional Waveform Analyser run uuid (see
 *  src/lib/site.ts's listAnalyses) written alongside `request` in the Inbox file, so a running
 *  instance's own designer -- on whichever backend the player chose -- can forward it to
 *  boxofsynths.com's `POST /api/v1/design` and aim the hosted designer at that recording's
 *  measured fingerprint. Omitted entirely (not written as null/undefined) when not given. */
export function requestDesign(request: string, analysisRun?: string): { ok: boolean; file: string } {
  const body: Record<string, unknown> = { request };
  if (analysisRun) body.analysis_run = analysisRun;
  return { ok: true, file: dropInInbox('agent.request.json', body) };
}

/** The look (James, 11 Sep 2026: "Can MCP affect theme? Should be yes"). A `*.theme.json` in the
 *  Inbox: `id` picks a built-in or installed theme (plugin_status lists them under
 *  status.themes), `theme` installs a whole theme JSON (make_theme's output) into the player's
 *  Themes folder and shows it, `appearance` flips dark / light / system. Any one alone is enough. */
export function setPluginTheme(id?: string, theme?: unknown, appearance?: 'dark' | 'light' | 'system'): { ok: boolean; file: string } {
  const body: Record<string, unknown> = {};
  if (id) body.id = id;
  if (theme) body.theme = theme;
  if (appearance) body.appearance = appearance;
  return { ok: true, file: dropInInbox('agent.theme.json', body) };
}

export interface PendingRequest { id: string; request: string; revision: boolean; row: number; patch: unknown; standing: string; at: string; file: string }

/** The player's requests waiting in the Outbox (MCP method), oldest first. */
export function readRequests(): PendingRequest[] {
  const dir = outboxDir();
  if (!fs.existsSync(dir)) return [];
  const out: PendingRequest[] = [];
  for (const name of fs.readdirSync(dir).filter((n) => n.endsWith('.request.json')).sort()) {
    const file = path.join(dir, name);
    try {
      const v = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>;
      out.push({ id: String(v.id ?? name.replace('.request.json', '')), request: String(v.request ?? ''), revision: Boolean(v.revision),
        row: Number(v.row ?? 0), patch: v.patch, standing: String(v.standing ?? ''), at: String(v.at ?? ''), file });
    } catch { /* a file mid-write: next time */ }
  }
  return out;
}

export interface PluginStatus { running: boolean; age_seconds?: number; status?: unknown; status_file: string; inbox: string; outbox: string; note?: string }

/** status.json is rewritten by the plugin whenever something changes; a file older than a few
 *  minutes usually means no instance is open (the last one closed cleanly leaves it in place). */
export function pluginStatus(): PluginStatus {
  const file = statusPath();
  if (!fs.existsSync(file)) return { running: false, status_file: file, inbox: inboxDir(), outbox: outboxDir(), note: 'No status.json yet: open Box Of Synths once and it writes one within two seconds.' };
  const age = (Date.now() - fs.statSync(file).mtimeMs) / 1000;
  let status: unknown = null;
  try { status = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { status = null; }
  return { running: age < 180, age_seconds: Math.round(age), status, status_file: file, inbox: inboxDir(), outbox: outboxDir(),
    note: age < 180 ? undefined : 'status.json is stale: the plugin may not be open. Files dropped in the Inbox wait until it is.' };
}

// ---------------------------------------------------------------- drawn waves
// A drawn wave goes in as one cycle of samples; the app matches it with its own matcher (no model,
// no tokens, about a second), saves every take in the library, puts take 1 on the synth and writes
// <library>/Outbox/<id>.draw.json. There is no app message for "use take 2": plugin_use_draw_take
// reads that file and loads the take's patch through the same door plugin_load_patch uses.

export const DRAW_MIN_SAMPLES = 8;
export const DRAW_MAX_SAMPLES = 4096;
export const DRAW_MAX_TAKES = 4;
export const DRAW_WAIT_MS = 12000;
export const DRAW_POLL_MS = 250;

export const NAMED_SHAPES = ['sine', 'saw', 'square', 'triangle', 'pulse'] as const;
export type NamedShape = (typeof NAMED_SHAPES)[number];

export interface DrawError { type: string; message: string }
export interface DrawTakeSummary { take: number; name?: string; how?: string; error_db?: number; applied?: boolean }
export type DrawResult =
  | { ok: true; id: string; shape?: string; takes: DrawTakeSummary[]; note?: string }
  | { ok: false; id: string; waiting: true; note: string }
  | { ok: false; id?: string; error: DrawError };

/** One cycle of a named shape, starting at zero where the shape allows it, so an agent can ask for
 *  a classic wave without sending numbers. The pulse is 10% wide (high for the first tenth). */
export function shapeToSamples(shape: NamedShape, points = 256): number[] {
  const n = Math.max(DRAW_MIN_SAMPLES, Math.min(DRAW_MAX_SAMPLES, Math.round(points)));
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const t = i / n;
    switch (shape) {
      case 'sine': out.push(Math.sin(2 * Math.PI * t)); break;
      case 'saw': out.push(2 * t - 1); break;
      case 'square': out.push(t < 0.5 ? 1 : -1); break;
      case 'triangle': out.push(t < 0.25 ? 4 * t : t < 0.75 ? 2 - 4 * t : 4 * t - 4); break;
      case 'pulse': out.push(t < 0.1 ? 1 : -1); break;
    }
  }
  return out;
}

/** Ids become file names, so they are a closed token: no slash, no dots, nothing a path could hide in. */
const DRAW_ID = /^[A-Za-z0-9_-]{6,40}$/;

function badId(id: unknown): DrawError | null {
  return typeof id === 'string' && DRAW_ID.test(id)
    ? null
    : { type: 'bad_id', message: 'A draw id is 6 to 40 letters, digits, dashes or underscores.' };
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function drawResultPath(id: string): string { return path.join(outboxDir(), `${id}.draw.json`); }

/** Reads the app's answer for a drawing, whole file or nothing. */
export function readDrawResult(id: string): { ok: true; result: Record<string, unknown> } | { ok: false; error: DrawError } {
  const bad = badId(id);
  if (bad) return { ok: false, error: bad };
  const file = drawResultPath(id);
  if (!fs.existsSync(file)) return { ok: false, error: { type: 'unknown_id', message: `No drawing result for ${id} in the Outbox (yet). The app answers within a couple of seconds when it is open.` } };
  try {
    return { ok: true, result: JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown> };
  } catch {
    return { ok: false, error: { type: 'unreadable', message: `The result for ${id} could not be read; it may still be mid-write, try again.` } };
  }
}

/** The agent gets the takes without their patches: each is a whole patch, far too bulky to read
 *  back, and plugin_use_draw_take fetches the one it wants from the Outbox file. */
function summarise(id: string, raw: Record<string, unknown>): DrawResult {
  if (typeof raw.error === 'string') return { ok: false, id, error: { type: 'refused', message: raw.error } };
  const takes = Array.isArray(raw.takes) ? raw.takes : [];
  return {
    ok: true,
    id,
    ...(typeof raw.shape === 'string' ? { shape: raw.shape } : {}),
    takes: takes.map((t) => {
      const { take, name, how, error_db, applied } = (t ?? {}) as Record<string, unknown>;
      return { take: Number(take), name: name as string, how: how as string, error_db: error_db as number, applied: Boolean(applied) };
    }),
    ...(typeof raw.note === 'string' ? { note: raw.note } : {}),
  };
}

/** Sends a drawn wave to the running app and waits for its answer. Out-of-range values are
 *  clamped (a hand-drawn line overshoots); wrong lengths and non-numbers are refused. `opts` exists
 *  so tests need not wait the full twelve seconds. */
export async function drawWave(
  samples: number[],
  takes = DRAW_MAX_TAKES,
  words?: string,
  opts: { timeoutMs?: number; pollMs?: number } = {},
): Promise<DrawResult> {
  if (!Array.isArray(samples) || samples.length < DRAW_MIN_SAMPLES || samples.length > DRAW_MAX_SAMPLES) {
    return { ok: false, error: { type: 'bad_samples', message: `samples must be one cycle of ${DRAW_MIN_SAMPLES} to ${DRAW_MAX_SAMPLES} numbers; got ${Array.isArray(samples) ? samples.length : 'none'}.` } };
  }
  const bad = samples.findIndex((v) => typeof v !== 'number' || !Number.isFinite(v));
  if (bad >= 0) return { ok: false, error: { type: 'bad_samples', message: `samples[${bad}] is not a finite number.` } };
  const clampedTakes = Math.max(1, Math.min(DRAW_MAX_TAKES, Math.round(Number.isFinite(takes) ? takes : DRAW_MAX_TAKES)));
  const id = `draw-${randomBytes(5).toString('hex')}`;
  const body: Record<string, unknown> = { id, samples: samples.map((v) => Math.max(-1, Math.min(1, v))), takes: clampedTakes };
  if (words) body.words = words;
  dropInInbox('agent.draw.json', body);

  const timeoutMs = opts.timeoutMs ?? DRAW_WAIT_MS;
  const pollMs = opts.pollMs ?? DRAW_POLL_MS;
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const read = readDrawResult(id);
    if (read.ok) return summarise(id, read.result);
    // A file seen mid-write is retried like a missing one; the app writes it whole, so this is rare.
    if (Date.now() >= deadline) break;
    await sleep(pollMs);
  }
  return {
    ok: false, id, waiting: true,
    note: 'No answer from the app yet: Box Of Synths may be closed or busy (it polls its Inbox every two seconds). The drawing waits in the Inbox. Once it lands, plugin_use_draw_take with this id will work; or call it again later.',
  };
}

/** Puts another take from an earlier drawing on the synth, through the same Inbox door as plugin_load_patch. */
export function useDrawTake(id: string, take: number): { ok: true; file: string; id: string; take: number } | { ok: false; error: DrawError } {
  const read = readDrawResult(id);
  if (!read.ok) return read;
  const takes = Array.isArray(read.result.takes) ? (read.result.takes as Array<Record<string, unknown>>) : [];
  const found = takes.find((t) => Number(t.take) === take);
  if (!found || !found.patch) {
    const have = takes.map((t) => Number(t.take)).join(', ') || 'none';
    return { ok: false, error: { type: 'unknown_take', message: `Drawing ${id} has no take ${take} (takes: ${have}).` } };
  }
  const loaded = loadPatchIntoPlugin(found.patch, undefined, `drawn take ${take}: ${String(found.how ?? '').slice(0, 250)}`);
  return { ok: true, file: loaded.file, id, take };
}
