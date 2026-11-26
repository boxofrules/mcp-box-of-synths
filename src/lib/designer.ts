// A line-by-line TypeScript port of bos_synth::OfflineDesigner::design()
// (Source/SynthPrompt.h) -- the rule-based, database-backed patch designer that runs
// with no AI key, and is also the AI-failure fallback in the plugin. design_patch uses
// this as its primary implementation (see server.ts for why: the built console tool's
// `design "<request>"` mode only prints a human summary, not JSON -- it can't be the
// source of a complete patch. It's still consulted for a best-effort cross-check when
// available; see binary.ts).
import type { KnowledgeBase } from './knowledge.js';

type Var = Record<string, any>;

/** fuzzy contains: exact substring, or a 2-char-forgiving prefix for typos
 *  ("jamersen" still hits "jamerson"). */
function fz(hay: string, tok: string): boolean {
  return hay.includes(tok) || (tok.length >= 6 && hay.includes(tok.slice(0, tok.length - 2)));
}

const STOP_WORDS = new Set([
  'sound', 'like', 'tone', 'with', 'from', 'this', 'that', 'want', 'give', 'make', 'design', 'synth', 'patch',
]);

function tokenize(request: string): string[] {
  return request
    .toLowerCase()
    .split(/[\s,.;:/()\-'"]+/)
    .filter((t) => t.length > 0);
}

function avgNum(v: unknown, fallback: number): number {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (Array.isArray(v) && v.length > 0) {
    const nums = v.filter((x) => typeof x === 'number' && Number.isFinite(x)) as number[];
    if (nums.length) return nums.reduce((a, b) => a + b, 0) / nums.length;
  }
  return fallback;
}
function asString(v: unknown): string {
  return typeof v === 'string' ? v : '';
}
function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}
/** JUCE var::isObject() equivalent: true for a plain object, false for arrays/null/etc. */
function isObj(v: unknown): v is Var {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** design() returns the SAME raw, partial shape OfflineDesigner::design() builds in
 *  C++ (a bare DynamicObject -- not every recipe field is set). Callers should run it
 *  through recipe.ts's parsePatch/serializePatch (see design_patch in server.ts) to
 *  get a complete, canonical patch, exactly as the plugin's own call sites do
 *  (`proc->setPatchJson(JSON::toString(OfflineDesigner::design(...)))` re-parses it). */
/** Everyday words that are also artists' names; alone they never identify a record. */
const COMMON_WORDS = new Set([
  'long', 'take', 'that', 'little', 'black', 'white', 'blue', 'red', 'green', 'new', 'young', 'old', 'free', 'love', 'hot',
  'cold', 'sweet', 'dark', 'light', 'fire', 'water', 'wild', 'good', 'cars', 'boys', 'girls', 'kids', 'people', 'band',
  'club', 'crew', 'house', 'city', 'street', 'king', 'queen', 'baby', 'live', 'real', 'future', 'modern', 'lost', 'mad',
  'pretty', 'killer', 'american', 'hard', 'soft', 'deep', 'high', 'low', 'music', 'radio', 'disco', 'electric', 'gold',
  'silver', 'sound', 'sounds', 'world', 'night', 'day', 'days', 'time', 'life', 'heart', 'star', 'stars', 'sun', 'moon',
  'dead', 'bad', 'big', 'small', 'true', 'next', 'last', 'first', 'kind', 'way', 'home', 'family', 'friends', 'brothers',
  'sisters', 'wolf', 'cat', 'cats', 'dog', 'dogs', 'bird', 'birds', 'ocean', 'river', 'sea', 'beach', 'summer', 'winter',
  'spring', 'years', 'year', 'week', 'weekend', 'pure', 'super', 'cool', 'crazy', 'simple', 'plain', 'common', 'mean',
  'punk', 'funk', 'soul', 'jazz', 'rock', 'metal', 'pop', 'rap', 'beat', 'beats', 'boy', 'girl', 'man', 'men', 'women',
  'kid', 'gang', 'mob', 'project', 'orchestra', 'system', 'machine', 'nation', 'united', 'state', 'states', 'north',
  'south', 'east', 'west', 'dance', 'trance', 'techno', 'garage', 'grime', 'drill', 'trap', 'wave', 'bass', 'lead', 'pad',
  'keys', 'arp', 'stab',
]);

/** An artist's name is hit by one of its whole words, or (7 letters and up) a near-typo of similar length. */
function artistFz(words: string[], t: string): boolean {
  if (words.includes(t)) return true;
  if (t.length < 7) return false;
  // same length, one letter wrong: "jamersen" is Jamerson; "gorilla" is not Gorillaz
  return words.some((w) => {
    if (w.length !== t.length) return false;
    let diff = 0;
    for (let i = 0; i < t.length && diff < 2; i++) if (w[i] !== t[i]) diff++;
    return diff <= 1;
  });
}

/** A resolved database match: the entry itself plus the score the gate gave it. */
export interface IdentityMatch {
  entry: Var;
  score: number;
}

/** The identity-gated iconic match, lifted verbatim out of design() so resolve_identity
 *  can report it on its own. One implementation, two callers -- the gate must not drift
 *  between what the designer picks and what the agent is told was picked.
 *  The rules (same as OfflineDesigner::design in Source/SynthPrompt.h, now that the iconic
 *  array holds thousands of charts records): a whole word of the artist's name (or a
 *  near-typo of similar length), everyday words only beside a distinctive one or the whole
 *  name, two title words or the whole title, and a one-word title only when that word IS
 *  the record. `request` must be the raw request, NOT the keyword soup design() folds the
 *  matched entries back into -- `low.includes(artist)` below depends on that. */
export function matchIconic(request: string, iconic: unknown[]): IdentityMatch | undefined {
  const low = request.toLowerCase();
  const toks = tokenize(low);
  const isStop = (t: string) => STOP_WORDS.has(t);

  let icon: Var | undefined;
  let best = 0;
  for (const e of iconic as Var[]) {
    const artist = asString(e.artist).toLowerCase();
    const song = asString(e.song).toLowerCase();
    const hay = JSON.stringify(e).toLowerCase();
    const artistWords = artist.split(/[\s,.&'\-]+/).filter(Boolean);
    let nameHits = 0;
    let weakName = 0;
    let songHits = 0;
    let sc = 0;
    let strongSong = false;
    for (const t of toks) {
      if (isStop(t) || t.length < 3) continue;
      const artistHit = artistFz(artistWords, t);
      if (!hay.includes(t) && !artistHit) continue;
      if (artistHit) {
        if (COMMON_WORDS.has(t)) weakName++;
        else nameHits++;
      }
      if (t.length < 4) continue;
      sc++;
      if (song.includes(t)) {
        songHits++;
        if (t.length >= 5 && !song.includes(' ') && !COMMON_WORDS.has(t)) strongSong = true;
      }
    }
    if (weakName > 0 && (nameHits > 0 || (artist.length >= 4 && low.includes(artist)))) nameHits += weakName;
    if (song.length >= 5 && low.includes(song)) {
      if (song.includes(' ')) {
        strongSong = true;
        sc += 3;
      } else if (!COMMON_WORDS.has(song)) strongSong = true;
    }
    sc += nameHits + songHits;
    if ((nameHits >= 1 || songHits >= 2 || strongSong) && sc > best) {
      best = sc;
      icon = e;
    }
  }
  return icon ? { entry: icon, score: best } : undefined;
}

/** The architecture (synth model) match, lifted out of design() for the same reason.
 *  Scores a token per distinctive hit on "<id> <name> <maker>"; the `generic` set stops
 *  "bass"/"saw"/"poly" and friends from electing an arbitrary model on their own. */
export function matchArchitecture(request: string, synths: unknown[]): IdentityMatch | undefined {
  const toks = tokenize(request.toLowerCase());
  const isStop = (t: string) => STOP_WORDS.has(t);

  let arch: Var | undefined;
  let best = 0;
  const generic = new Set(['lead', 'bass', 'pad', 'poly', 'mono', 'saw', 'sub', 'wave', 'model']);
  for (const e of synths as Var[]) {
    const ident = `${asString(e.id)} ${asString(e.name)} ${asString(e.maker)}`.toLowerCase();
    let sc = 0;
    for (const t of toks) {
      if (isStop(t) || t.length < 3 || !fz(ident, t)) continue;
      if (!generic.has(t)) sc++;
    }
    if (sc > best) {
      best = sc;
      arch = e;
    }
  }
  return arch ? { entry: arch, score: best } : undefined;
}

export function design(request: string, kb: Pick<KnowledgeBase, 'synths' | 'iconic'>): Var {
  let low = request.toLowerCase();

  const icon = matchIconic(request, kb.iconic)?.entry;
  const arch = matchArchitecture(request, kb.synths)?.entry;

  // fold selective fields of the matched entries into the keyword soup (whole-JSON
  // leaks flags -- e.g. "303" inside another synth's description)
  if (icon) low += ' ' + `${asString(icon.genre)} ${asString(icon.notes)} ${asString(icon.synth)}`.toLowerCase();
  if (arch) low += ' ' + `${asString(arch.cls)} ${asString(arch.name)} ${asString(arch.emulate)}`.toLowerCase();

  const bass = low.includes('bass') || low.includes('808') || low.includes('reese') || low.includes('sub');
  const pad = low.includes('pad') || low.includes('lush') || low.includes('string') || low.includes('ambient');
  const pluck = low.includes('pluck') || low.includes('arp') || low.includes('stab');
  const lead = !bass && !pad && !pluck;
  const superSaw = low.includes('trance') || low.includes('supersaw') || low.includes('hyper');
  const acid = low.includes('303') || low.includes('acid');
  const dark = low.includes('dark') || low.includes('warm');
  const bright = low.includes('bright') || low.includes('cutting') || low.includes('glassy');

  const o: Var = {};
  o.name = pad ? 'Designed Pad' : bass ? (acid ? 'Acid Line' : 'Designed Bass') : pluck ? 'Designed Pluck' : superSaw ? 'Supersaw Lead' : 'Designed Lead';
  o.family = pad ? 'pad' : bass ? 'bass' : pluck ? 'pluck' : 'lead';

  const oscs: Var[] = [];
  const osc = (wave: string, oct: number, det: number, lvl: number, uni: number, ud: number) =>
    oscs.push({ wave, octave: oct, detune_cents: det, level: lvl, unison: uni, unison_detune_cents: ud });
  if (superSaw) osc('saw', 0, 0, 1.0, 7, 16);
  else if (acid) osc('saw', 0, 0, 1.0, 1, 0);
  else if (pad) {
    osc('saw', 0, 6, 0.9, 2, 8);
    osc('saw', 0, -6, 0.9, 2, 8);
  } else if (bass) {
    osc('saw', -1, 0, 1.0, 1, 0);
    osc('square', -1, 5, 0.4, 1, 0);
  } else {
    osc('saw', 0, 5, 1.0, 1, 0);
    osc('saw', 0, -5, 0.9, 1, 0);
  }
  o.oscs = oscs;

  o.sub = { wave: 'sine', octave: -1, level: bass ? 0.5 : 0.0 };
  o.noise = pad ? 0.03 : 0.0;

  const filter: Var = {
    type: acid ? 'lp24' : bass ? 'lp24' : 'lp12',
    cutoff_hz: bright ? 6000 : dark ? 900 : pad ? 1800 : bass ? 700 : 3500,
    res: acid ? 0.75 : 0.15,
    env_amount: acid ? 0.6 : pluck ? 0.5 : bass ? 0.3 : 0.15,
    key_track: 0.5,
    drive: acid ? 0.4 : 0.1,
  };
  o.filter = filter;

  const env = (a: number, d: number, s: number, r: number) => ({ a_ms: a, d_ms: d, s, r_ms: r });
  o.amp_env = pad ? env(600, 800, 0.8, 1200) : pluck ? env(2, 260, 0.0, 260) : bass ? env(3, 180, 0.7, 150) : env(5, 220, 0.85, 280);
  o.filter_env = pluck ? env(1, 200, 0.1, 200) : acid ? env(1, 160, 0.05, 160) : env(3, 300, 0.35, 300);

  o.lfos = [{ shape: 'tri', rate_hz: 5.5, dest: 'pitch', amount: lead ? 0.005 : 0.0, delay_ms: 350 }];

  o.glide_ms = acid ? 60 : 0;
  o.mono = acid || (bass && !pad);
  o.velocity_to = { amp: 0.4, cutoff: pluck ? 0.4 : 0.2 };

  const chorus: Var = { on: pad || superSaw, rate_hz: 0.7, depth_ms: 3.0, mix: pad ? 0.5 : 0.35 };
  const delay: Var = { on: pluck || superSaw, time_ms: 375, feedback: 0.35, mix: 0.18 };
  o.fx = { chorus, delay };

  const controls: Var[] = [];
  const ctl = (id: string, label: string, mn: number, mx: number, def: number, unit: string, target: string, scale: number) =>
    controls.push({ id, label, min: mn, max: mx, default: def, unit, maps: [{ target, scale }] });
  ctl('bright', 'BRIGHT', -1.5, 1.5, 0, 'oct', 'filter.cutoff_oct', 1);
  ctl('res', 'RES', -0.3, 0.5, 0, '', 'filter.res', 1);
  ctl('attack', 'ATTACK', -100, 800, 0, 'ms', 'amp_env.a_ms', 1);
  ctl('release', 'RELEASE', -200, 1500, 0, 'ms', 'amp_env.r_ms', 1);
  if (superSaw || pad) ctl('wide', 'WIDE', -8, 24, 0, 'ct', 'osc.unison_detune_cents', 1);
  else ctl('drift', 'DRIFT', -6, 12, 0, 'ct', 'osc.detune_cents', 1);
  ctl('space', 'SPACE', -0.3, 0.5, 0, '', 'fx.chorus.mix', 1);
  o.controls = controls;
  o.values = {};

  // -------------------------------------------------- apply the matched database
  // entry's measured numbers over the mood defaults
  const patchV: Var | undefined = icon && isObj(icon.patch) ? icon.patch : undefined;
  if (patchV) {
    const co = avgNum(patchV.cutoff_hz, 0);
    if (co > 0) filter.cutoff_hz = co;
    const rd = avgNum(patchV.res_db, -1);
    if (rd >= 0) filter.res = clamp(rd / 8.0, 0.05, 0.85);
    const ftxt = asString(patchV.filter);
    if (ftxt) filter.type = ftxt.includes('12') ? 'lp12' : 'lp24';
    const det = avgNum(patchV.detune_cents, 0);
    if (det > 0) {
      oscs.forEach((so, i) => {
        if ((so.unison ?? 1) <= 1.0) so.detune_cents = i === 0 ? det * 0.5 : -det * 0.5;
      });
    }
    const gl = avgNum(patchV.portamento_ms, 0);
    if (gl > 0) {
      o.glide_ms = gl;
      o.mono = true;
    }
    const at = avgNum(patchV.attack_ms, -1);
    if (at >= 0) o.amp_env.a_ms = Math.max(1.0, at);
    if (asString(patchV.lfo).toLowerCase().includes('cutoff')) {
      o.lfos[0] = { ...o.lfos[0], dest: 'cutoff', rate_hz: 4.0, amount: 0.6, delay_ms: 0 };
    }
  }

  if (arch) {
    const fv = isObj(arch.filter) ? arch.filter : {};
    let slope: unknown = fv.slope_db_oct;
    if (Array.isArray(slope) && slope.length === 1) slope = slope[0];
    if (typeof slope === 'number' && !patchV) {
      filter.type = slope <= 12.0 ? 'lp12' : 'lp24';
    }
    const chor = isObj(arch.chorus) ? arch.chorus : undefined;
    const extraChorus = isObj(arch.extra) ? arch.extra.chorus : undefined;
    const chObj = chor ?? (isObj(extraChorus) ? extraChorus : undefined);
    if (chObj) {
      chorus.on = true;
      chorus.rate_hz = avgNum(chObj.mode1_hz, 0.5);
      chorus.depth_ms = avgNum(chObj.delay_ms, 3.0);
      if (chorus.mix < 0.4) chorus.mix = 0.5;
    }
  }

  if (icon) o.name = `${asString(icon.artist)} '${asString(icon.song)}'`;
  else if (arch) o.name = `${asString(arch.name)} ${o.name}`;

  return o;
}
