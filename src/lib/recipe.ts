import { CONTRACT_JSON_PATH } from './paths.js';
import { readFileSync } from 'node:fs';
// A faithful TypeScript port of inst-box-of-synths/Source/SynthRecipe.h's
// bos_synth::Patch::fromVar() / toVar(). Mirrors its defaults, clamps and quirks
// deliberately -- including two real asymmetries found by close reading:
//
//  1. `oscs` is internally a FIXED 3-slot array (mirrors std::array<OscSpec,3>) plus
//     a separate `numOscs` (1-3, from the input array's length, clamped) that decides
//     how many slots toVar serializes. Slots beyond numOscs still exist and are still
//     addressable by the parameter registry (osc3.wave on a 1-osc patch is a real,
//     settable value -- it just won't appear in the JSON until numOscs is raised).
//     `lfos` has no such count; it is always a FIXED 3-element array (two before 15 Sep 2026) that's ALWAYS
//     fully serialized, and any slot the input didn't specify keeps the struct's
//     compiled defaults (dest="pitch"), not the per-field parse default used when an
//     lfo object IS present but missing that one key (dest="cutoff"). Same fixed
//     shape as oscs' backing store, different fallback -- verified in SynthRecipe.h.
//  2. `schema`: fromVar defaults a *missing* schema to 1, but toVar always writes
//     the current kSchemaVersion regardless of what was read in. The read value
//     is effectively inert. We keep it anyway, for fidelity, and always serialise the current one.


/** The closed word lists of the recipe. They are NOT written here: scripts/extract-contract.mjs reads
 *  them from the app's source into data/contract.generated.json, so they cannot drift from the app
 *  again (26 Nov 2026: this file still said schema 2, two LFOs and six waves while the app wrote
 *  schema 3, three LFOs and 66 waves, and validate_patch rejected nearly every sound the app saved). */
interface Contract {
  schema: number; granular_schema: number; lfo_count: number; classic_waves: number;
  waves: string[]; lfo_shapes: string[]; lfo_dests: string[]; filter_types: string[]; filter2_types: string[];
  filter2_routings: string[]; pitch_env_dests: string[]; sync: string[]; width_modes: string[]; vowels: string[];
  link_sources: string[]; link_targets: string[]; control_targets: string[]; fx_refs: string[];
}
const CONTRACT = JSON.parse(readFileSync(CONTRACT_JSON_PATH, 'utf8')) as Contract;

/** The schema this server writes for an ordinary sound, and for a granular one. */
export const SCHEMA_VERSION = CONTRACT.schema;
export const GRANULAR_SCHEMA_VERSION = CONTRACT.granular_schema;
export const LFO_COUNT = CONTRACT.lfo_count;

/** oscs[].wave: the six classic words, then every wave in the bank by its slug. */
export const WAVE_NAMES: readonly string[] = CONTRACT.waves;
export const CLASSIC_WAVE_COUNT = CONTRACT.classic_waves;
/** lfos[].shape: the five classics, then every bank wave. */
export const LFO_SHAPE_NAMES: readonly string[] = CONTRACT.lfo_shapes;
export const LFO_DEST_NAMES: readonly string[] = CONTRACT.lfo_dests;
/** lfos[].sync and fx.delay.sync: "" is free-running; a note value locks to the host tempo. */
export const LFO_SYNC_NAMES: readonly string[] = CONTRACT.sync;
export const FILTER_TYPE_NAMES: readonly string[] = CONTRACT.filter_types;
export const FILTER2_TYPE_NAMES: readonly string[] = CONTRACT.filter2_types;
export const FILTER2_ROUTING_NAMES: readonly string[] = CONTRACT.filter2_routings;
export const PITCH_ENV_DEST_NAMES: readonly string[] = CONTRACT.pitch_env_dests;
export const WIDTH_MODE_NAMES: readonly string[] = CONTRACT.width_modes;
export const VOWEL_NAMES: readonly string[] = CONTRACT.vowels;
export const SUB_WAVE_NAMES = ['square', 'sine'] as const;
/** family is a label the app shows and the designer steers by; the app itself accepts any word
 *  (a sound started from scratch is "init", a drum is "drum"). These are the ones it writes. */
export const FAMILIES = ['lead', 'bass', 'pad', 'pluck', 'keys', 'arp', 'fx', 'init', 'drum', 'perc'] as const;
export const IR_SOURCES = ['library', 'file', 'url'] as const;
export const ANALOGUE_VOICE_NAMES = [
  'Weight 01', 'Warm 01', 'Big 01', 'Outlier 01', 'Clean 01', 'Outlier 02', 'Bright 01', 'Tidy 01',
  'Weight 02', 'Soft 01', 'Lean 01', 'Lean 02', 'Big 02', 'Bright 02', 'Soft 02', 'Clean 02',
  'Tidy 02', 'Smooth 01', 'Warm 02', 'Smooth 02',
] as const;

/** controls[].maps[].target: what a macro may move (Patch::resolved() in SynthRecipe.h). */
export const CONTROL_TARGETS: readonly string[] = [...new Set([...CONTRACT.control_targets, 'analogue.amount'])];
/** links[].source: an LFO, an envelope, a per-note or performance value, a macro ("macro:<id>"),
 *  another row ("row:<n>") or the plugin's sidechain input (ModMatrix.h). */
export const LINK_SOURCES: readonly string[] = CONTRACT.link_sources;
/** links[].target keys (ModMatrix.h). */
export const LINK_TARGETS: readonly string[] = CONTRACT.link_targets;
export const SLOT_KINDS = ['param', 'macro', 'mod', 'ir', 'fx'] as const;
/** The post processing tiles a slot of kind "fx" can name; "fx.file.<name>" is an effect file. */
export const FX_REFS: readonly string[] = CONTRACT.fx_refs;

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}
function num(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}
function str(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v : fallback;
}
function toBool(v: unknown, fallback: boolean): boolean {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v !== 0;
  if (typeof v === 'string') return v === 'true' || v === '1';
  return fallback;
}
function idx(names: readonly string[], value: string, notFound: number): number {
  const i = names.indexOf(value);
  return i === -1 ? notFound : i;
}
export const waveIdx = (w: string) => idx(WAVE_NAMES, w, 0);
export const lfoShapeIdx = (w: string) => idx(LFO_SHAPE_NAMES, w, 0);
export const lfoDestIdx = (w: string) => idx(LFO_DEST_NAMES, w, 1);
export const lfoSyncIdx = (w: string) => idx(LFO_SYNC_NAMES, w, 0);
export const filterTypeIdx = (w: string) => idx(FILTER_TYPE_NAMES, w, 0);

// ---------------------------------------------------------------- internal shape

export interface OscSpec {
  wave: number;
  octave: number;
  detuneCents: number;
  pw: number;
  level: number;
  unison: number;
  unisonDetuneCents: number;
  /** FM and additive (6 Sep): a frequency multiplier, the operator that phase-modulates this one
   *  (1..3, 0 none), its depth 0-12, how much the filter envelope drives it 0-1, self-feedback 0-1,
   *  and for wave "harmonic" up to 16 partial levels. */
  ratio: number;
  fmFrom: number;
  fmIndex: number;
  fmEnv: number;
  feedback: number;
  harmonics: number[];
  /** 15 Sep 2026 on: hard sync and ring from the oscillator before, inverted output, and a morph
   *  towards one of the five classic waves. Phases ride with a drawn harmonic wave. */
  sync: boolean;
  ring: boolean;
  invert: boolean;
  morph: number;
  morphTo: number;
  harmonicPhases: number[] | null;
}
export interface EnvSpec {
  aMs: number;
  dMs: number;
  s: number;
  rMs: number;
}
export interface LfoSpec {
  shape: number;
  rateHz: number;
  dest: number;
  amount: number;
  delayMs: number;
  /** "" free-running at rateHz, or a note value that locks rate and phase to the host tempo (14 Sep 2026). */
  sync: number;
  keytrack: boolean;
}
export interface ControlMap {
  target: string;
  scale: number;
  off: boolean;
  bake: number;
}
export interface Control {
  id: string;
  label: string;
  unit: string;
  tip: string; // the designer's own sentence on what it does (6 Sep 2026); '' when none
  min: number;
  max: number;
  def: number;
  on: boolean;
  maps: ControlMap[];
}
/** A slot on the row: kind "param" (a registry id in ref), "macro" (a controls[].id), "mod",
 *  "ir", or "fx" (a post processing tile, ref one of FX_REFS). `locked` slots survive a redesign. */
export interface Slot {
  kind: string;
  ref: string;
  label: string;
  locked: boolean;
  bypassed: boolean;
  position: number; // fx tiles only; -1 when the app has not placed it
}
export interface Link {
  source: string;
  target: string;
  depth: number; // -1..1
  on: boolean;
}
/** The modules after the voices: fx/FxParams.h, in the recipe's own words. */
export interface Modules {
  br108: { on: boolean; channel: number; colour: number; warmth: number; loDb: number; midDb: number; hiDb: number; midIdx: number; drive: number };
  octave: { on: boolean; dir: number; mix: number };
  fuzz: { on: boolean; amount: number; bite: number; low: number; body: number; levelDb: number };
  crush: { on: boolean; bits: number; rate: number };
  /** A bank of three vowel peaks after the filter (14 Sep 2026), before flange. */
  formant: { on: boolean; vowelA: unknown; vowelB: unknown; morph: number; amount: number; res: number };
  flange: { on: boolean; amount: number; rateHz: number };
  phaser: { on: boolean; amount: number; rateHz: number };
}

export interface InternalPatch {
  name: string;
  family: string;
  oscs: [OscSpec, OscSpec, OscSpec]; // always exactly 3 (mirrors std::array<OscSpec,3>)
  numOscs: number; // 1-3; controls how many of the 3 slots are serialized
  subWave: number;
  subOctave: number;
  subLevel: number;
  noise: number;
  filterType: number;
  cutoffHz: number;
  res: number;
  envAmount: number;
  keyTrack: number;
  drive: number;
  ampEnv: EnvSpec;
  filterEnv: EnvSpec;
  lfos: LfoSpec[]; // always exactly LFO_COUNT (3), see file header note
  glideMs: number;
  mono: boolean;
  velToAmp: number;
  velToCutoff: number;
  chorusOn: boolean;
  chorusRate: number;
  chorusDepth: number;
  chorusMix: number;
  delayOn: boolean;
  delayMs: number;
  delayFb: number;
  delayMix: number;
  irName: string;
  irSource: string;
  irRef: string;
  irMix: number;
  irBlend: number;
  irPreGainDb: number;
  outGainDb: number; // mix.gain_db, -36..12
  outPan: number; // mix.pan, -1..1
  limitDb: number; // mix.limit_db, -24..0: the per-synth ceiling
  analogueVoice: number; // analogue.voice, 0-19
  analogueAmount: number; // analogue.amount, 0-100, additive; 0 = bypassed
  postOn: boolean; // post.on: the POST PROCESSING row is open
  modules: Modules;
  links: Link[];
  controls: Control[];
  slots: Slot[];
  values: Record<string, number | boolean | string>;
  schema: number;
  /** Everything in the caller's patch that this port does not model field by field (the second
   *  filter, the pitch envelope, tuning, granular, the newer effect modules, sournd slots ...).
   *  It is carried through untouched and written back, so reading a sound from the app and
   *  handing it back never loses a part of it. The newer registry parameters read and write here. */
  extra: Record<string, unknown>;
}

export function defaultModules(): Modules {
  return {
    br108: { on: false, channel: 0, colour: 100, warmth: 0, loDb: 0, midDb: 0, hiDb: 0, midIdx: 2, drive: 0 },
    octave: { on: false, dir: 0, mix: 0.5 },
    fuzz: { on: false, amount: 1, bite: 0, low: 0, body: 0, levelDb: 0 },
    crush: { on: false, bits: 8, rate: 4 },
    formant: { on: false, vowelA: 'a', vowelB: 'o', morph: 0.0, amount: 1.0, res: 0.6 },
    flange: { on: false, amount: 0.5, rateHz: 0.3 },
    phaser: { on: false, amount: 0.5, rateHz: 0.5 },
  };
}

function defaultOsc(): OscSpec {
  return { wave: 0, octave: 0, detuneCents: 0, pw: 0.5, level: 1.0, unison: 1, unisonDetuneCents: 10.0, ratio: 1.0, fmFrom: 0, fmIndex: 0, fmEnv: 0, feedback: 0, harmonics: [], sync: false, ring: false, invert: false, morph: 0, morphTo: 1, harmonicPhases: null };
}
function defaultLfo(): LfoSpec {
  // struct LfoSpec{} compiled defaults -- dest 0 ("pitch"), NOT the parse-time
  // default of 1 ("cutoff") used when an lfo object is present but its own
  // "dest" key is missing.
  return { shape: 0, rateHz: 5.0, dest: 0, amount: 0.0, delayMs: 0.0, sync: 0, keytrack: false };
}
export function defaultPatch(): InternalPatch {
  return {
    name: 'Init',
    family: 'lead',
    oscs: [defaultOsc(), defaultOsc(), defaultOsc()],
    numOscs: 1,
    subWave: 0,
    subOctave: -1,
    subLevel: 0.0,
    noise: 0.0,
    filterType: 0,
    cutoffHz: 4000.0,
    res: 0.1,
    envAmount: 0.0,
    keyTrack: 0.5,
    drive: 0.0,
    ampEnv: { aMs: 5, dMs: 200, s: 0.8, rMs: 300 },
    filterEnv: { aMs: 2, dMs: 300, s: 0.3, rMs: 300 },
    lfos: Array.from({ length: LFO_COUNT }, defaultLfo),
    glideMs: 0.0,
    mono: false,
    velToAmp: 0.5,
    velToCutoff: 0.0,
    chorusOn: false,
    chorusRate: 0.8,
    chorusDepth: 3.0,
    chorusMix: 0.4,
    delayOn: false,
    delayMs: 380.0,
    delayFb: 0.35,
    delayMix: 0.2,
    irName: '',
    irSource: '',
    irRef: '',
    irMix: 0.0,
    irBlend: 1.0,
    irPreGainDb: 0.0,
    outGainDb: 0.0,
    outPan: 0.0,
    limitDb: 0.0,
    analogueVoice: 4,
    analogueAmount: 0,
    postOn: false,
    modules: defaultModules(),
    links: [],
    controls: [],
    slots: [],
    values: {},
    schema: SCHEMA_VERSION,
    extra: {},
  };
}

// ---------------------------------------------------------------- fromVar (parse)

/** Accepts any JSON value and returns a fully-defaulted InternalPatch, exactly as
 *  lenient as Patch::fromVar (never throws; unknown/malformed fields fall back to
 *  documented defaults). Use validate.ts first if you need to reject bad input
 *  rather than silently default it. */
export function parsePatch(input: unknown): InternalPatch {
  const v = isObject(input) ? input : {};
  const p = defaultPatch();
  p.extra = structuredClone(v) as Record<string, unknown>;

  p.name = str(v.name, 'Untitled');
  p.family = str(v.family, 'lead');

  if (Array.isArray(v.oscs)) {
    p.numOscs = clamp(v.oscs.length, 1, 3);
    for (let i = 0; i < p.numOscs; i++) {
      const s = isObject(v.oscs[i]) ? v.oscs[i] : {};
      p.oscs[i] = {
        wave: waveIdx(str(s.wave, 'saw')),
        octave: Math.round(num(s.octave, 0)),
        detuneCents: num(s.detune_cents, 0),
        pw: num(s.pw, 0.5),
        level: num(s.level, 1.0),
        unison: clamp(Math.round(num(s.unison, 1)), 1, 7),
        unisonDetuneCents: num(s.unison_detune_cents, 10.0),
        ratio: clamp(num(s.ratio, 1.0), 0.01, 32),
        fmFrom: clamp(Math.round(num(s.fm_from, 0)), 0, 3),
        fmIndex: clamp(num(s.fm_index, 0), 0, 12),
        fmEnv: clamp(num(s.fm_env, 0), 0, 1),
        feedback: clamp(num(s.feedback, 0), 0, 1),
        harmonics: Array.isArray(s.harmonics)
          ? (s.harmonics as unknown[]).slice(0, 16).map((h) => clamp(num(h, 0), 0, 1))
          : [],
        sync: toBool(s.sync, false),
        ring: toBool(s.ring, false),
        invert: toBool(s.invert, false),
        morph: clamp(num(s.morph, 0), 0, 1),
        morphTo: clamp(idx(WAVE_NAMES.slice(0, 5), str(s.morph_to, 'square'), 1), 0, 4),
        harmonicPhases: Array.isArray(s.harmonic_phases) ? (s.harmonic_phases as unknown[]).slice(0, 16).map((h) => num(h, 0)) : null,
      };
      if (p.oscs[i].wave === 5 && p.oscs[i].harmonics.length === 0) p.oscs[i].harmonics = [1];
      // slots beyond numOscs (if any survive from defaultPatch) keep struct defaults,
      // exactly like the C++ array slots the fromVar loop never touches.
    }
  }

  if (isObject(v.sub)) {
    p.subWave = str(v.sub.wave, 'square') === 'sine' ? 1 : 0;
    p.subOctave = Math.round(num(v.sub.octave, -1));
    p.subLevel = num(v.sub.level, 0.0);
  }
  p.noise = num(v.noise, 0.0);

  if (isObject(v.filter)) {
    const f = v.filter;
    p.filterType = filterTypeIdx(str(f.type, 'lp24'));
    p.cutoffHz = num(f.cutoff_hz, 4000.0);
    p.res = num(f.res, 0.1);
    p.envAmount = num(f.env_amount, 0.0);
    p.keyTrack = num(f.key_track, 0.5);
    p.drive = num(f.drive, 0.0);
  }

  const parseEnv = (e: unknown, def: EnvSpec): EnvSpec => {
    if (!isObject(e)) return def;
    return {
      aMs: num(e.a_ms, def.aMs),
      dMs: num(e.d_ms, def.dMs),
      s: num(e.s, def.s),
      rMs: num(e.r_ms, def.rMs),
    };
  };
  p.ampEnv = parseEnv(v.amp_env, p.ampEnv);
  p.filterEnv = parseEnv(v.filter_env, p.filterEnv);

  if (Array.isArray(v.lfos)) {
    const n = Math.min(LFO_COUNT, v.lfos.length);
    for (let i = 0; i < n; i++) {
      const s = isObject(v.lfos[i]) ? v.lfos[i] : {};
      p.lfos[i] = {
        shape: lfoShapeIdx(str(s.shape, 'tri')),
        rateHz: num(s.rate_hz, 5.0),
        dest: lfoDestIdx(str(s.dest, 'cutoff')),
        amount: num(s.amount, 0.0),
        delayMs: num(s.delay_ms, 0.0),
        sync: lfoSyncIdx(str(s.sync, '')),
        keytrack: toBool(s.keytrack, false),
      };
    }
  }

  p.glideMs = num(v.glide_ms, 0.0);
  p.mono = toBool(v.mono, false);

  if (isObject(v.velocity_to)) {
    p.velToAmp = num(v.velocity_to.amp, 0.5);
    p.velToCutoff = num(v.velocity_to.cutoff, 0.0);
  }

  if (isObject(v.fx)) {
    if (isObject(v.fx.chorus)) {
      const ch = v.fx.chorus;
      p.chorusOn = toBool(ch.on, false);
      p.chorusRate = num(ch.rate_hz, 0.8);
      p.chorusDepth = num(ch.depth_ms, 3.0);
      p.chorusMix = num(ch.mix, 0.4);
    }
    if (isObject(v.fx.delay)) {
      const dl = v.fx.delay;
      p.delayOn = toBool(dl.on, false);
      p.delayMs = num(dl.time_ms, 380.0);
      p.delayFb = num(dl.feedback, 0.35);
      p.delayMix = num(dl.mix, 0.2);
    }
  }

  if (isObject(v.ir)) {
    p.irName = str(v.ir.name, '');
    p.irSource = str(v.ir.source, '');
    p.irRef = str(v.ir.ref, '');
    p.irMix = num(v.ir.mix, 0.0);
    p.irBlend = num(v.ir.blend, 1.0);
    p.irPreGainDb = num(v.ir.pre_gain_db, 0.0);
  }

  // the modules after the voices (SynthRecipe.h fromVar, "modules")
  if (isObject(v.modules)) {
    const m = v.modules;
    const d = p.modules;
    if (isObject(m.br108)) {
      const b = m.br108;
      d.br108 = {
        on: toBool(b.on, false),
        channel: clamp(Math.round(num(b.channel, 0)), 0, 19),
        colour: num(b.colour, 100),
        warmth: num(b.warmth, 0),
        loDb: num(b.lo_db, 0),
        midDb: num(b.mid_db, 0),
        hiDb: num(b.hi_db, 0),
        midIdx: clamp(Math.round(num(b.mid_idx, 2)), 0, 5),
        drive: num(b.drive, 0),
      };
    }
    if (isObject(m.octave)) d.octave = { on: toBool(m.octave.on, false), dir: Math.round(num(m.octave.dir, 0)) === 1 ? 1 : 0, mix: num(m.octave.mix, 0.5) };
    if (isObject(m.fuzz)) {
      const f = m.fuzz;
      d.fuzz = { on: toBool(f.on, false), amount: num(f.amount, 1), bite: num(f.bite, 0), low: num(f.low, 0), body: num(f.body, 0), levelDb: num(f.level_db, 0) };
    }
    if (isObject(m.crush)) d.crush = { on: toBool(m.crush.on, false), bits: clamp(num(m.crush.bits, 8), 2, 16), rate: clamp(num(m.crush.rate, 4), 1, 40) };
    if (isObject(m.formant)) {
      const fo = m.formant;
      d.formant = {
        on: toBool(fo.on, false),
        vowelA: fo.vowel_a ?? 'a', // a vowel word, or { f1, f2, f3 } for a custom one: carried as it is
        vowelB: fo.vowel_b ?? 'o',
        morph: clamp(num(fo.morph, 0.0), 0, 1),
        amount: clamp(num(fo.amount, 1.0), 0, 1),
        res: clamp(num(fo.res, 0.6), 0, 1),
      };
    }
    if (isObject(m.flange)) d.flange = { on: toBool(m.flange.on, false), amount: clamp(num(m.flange.amount, 0.5), 0, 1), rateHz: clamp(num(m.flange.rate_hz, 0.3), 0.05, 5) };
    if (isObject(m.phaser)) d.phaser = { on: toBool(m.phaser.on, false), amount: clamp(num(m.phaser.amount, 0.5), 0, 1), rateHz: clamp(num(m.phaser.rate_hz, 0.5), 0.05, 5) };
  }
  p.postOn = isObject(v.post) ? toBool(v.post.on, false) : false;
  if (isObject(v.mix)) {
    p.outGainDb = clamp(num(v.mix.gain_db, 0), -36, 12);
    p.limitDb = clamp(num(v.mix.limit_db, 0), -24, 0);
    p.outPan = clamp(num(v.mix.pan, 0), -1, 1);
  }

  if (isObject(v.analogue)) {
    p.analogueVoice = clamp(Math.round(num(v.analogue.voice, 4)), 0, 19);
    p.analogueAmount = clamp(Math.round(num(v.analogue.amount, 0)), 0, 100);
  }

  if (Array.isArray(v.slots)) {
    for (const sv of v.slots) {
      const s = isObject(sv) ? sv : {};
      // "param" is the schema-1 spelling and still loads; "ref" plus "kind" is current
      const ref = str(s.ref, str(s.param, ''));
      if (ref.length === 0) continue; // dropped, matching fromVar
      p.slots.push({ kind: str(s.kind, 'param'), ref, label: str(s.label, ''), locked: toBool(s.locked, false), bypassed: toBool(s.bypassed, false), position: Math.round(num(s.position, -1)) });
    }
  }

  if (Array.isArray(v.links)) {
    for (const lv of v.links) {
      const l = isObject(lv) ? lv : {};
      const source = str(l.source, ''), target = str(l.target, '');
      if (source.length === 0 || target.length === 0) continue;
      p.links.push({ source, target, depth: clamp(num(l.depth, 0.3), -1, 1), on: toBool(l.on, true) });
    }
  }

  p.schema = Math.round(num(v.schema, 1)); // fromVar's own default-if-missing is 1 (see file header)

  if (Array.isArray(v.controls)) {
    for (const cv of v.controls) {
      const c = isObject(cv) ? cv : {};
      const id = str(c.id, '');
      if (id.length === 0) continue; // dropped, matching fromVar
      const maps: ControlMap[] = [];
      if (Array.isArray(c.maps)) {
        for (const mv of c.maps) {
          const m = isObject(mv) ? mv : {};
          maps.push({ target: str(m.target, ''), scale: num(m.scale, 1.0), off: toBool(m.off, false), bake: num(m.bake, 0) });
        }
      }
      p.controls.push({
        id,
        label: str(c.label, id.toUpperCase()),
        unit: str(c.unit, ''),
        tip: str(c.tip, '').trim(),
        min: num(c.min, -1.0),
        max: num(c.max, 1.0),
        def: num(c.default, 0.0),
        on: toBool(c.on, true),
        maps,
      });
    }
  }

  if (isObject(v.values)) {
    for (const [key, val] of Object.entries(v.values)) {
      if (typeof val === 'number' || typeof val === 'boolean' || typeof val === 'string') {
        p.values[key] = val;
      }
    }
  }
  for (const c of p.controls) {
    if (!(c.id in p.values)) p.values[c.id] = c.def;
  }

  return p;
}

function isObject(v: unknown): v is Record<string, any> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

// ---------------------------------------------------------------- toVar (serialize)

/** Canonical JSON for a patch: every field present, enums resolved to their strings,
 *  schema always stamped at the current version -- exactly what
 *  Patch::fromVar(x).toVar() would produce in the plugin. */
export function serializePatch(p: InternalPatch): Record<string, unknown> {
  const granular = isObject(p.extra.granular) && toBool(p.extra.granular.enabled, false);
  const out: Record<string, unknown> = {
    name: p.name,
    family: p.family,
    oscs: p.oscs.slice(0, p.numOscs).map((o) => ({
      wave: WAVE_NAMES[o.wave] ?? WAVE_NAMES[0],
      octave: o.octave,
      detune_cents: o.detuneCents,
      pw: o.pw,
      level: o.level,
      unison: o.unison,
      unison_detune_cents: o.unisonDetuneCents,
      ...(Math.abs(o.ratio - 1) > 0.0001 ? { ratio: o.ratio } : {}),
      ...(o.fmFrom > 0 ? { fm_from: o.fmFrom, fm_index: o.fmIndex, fm_env: o.fmEnv } : {}),
      ...(o.feedback > 0.0001 ? { feedback: o.feedback } : {}),
      ...(o.sync ? { sync: true } : {}),
      ...(o.ring ? { ring: true } : {}),
      ...(o.invert ? { invert: true } : {}),
      ...(o.morph > 0.0001 ? { morph: o.morph, morph_to: WAVE_NAMES[clamp(o.morphTo, 0, 4)] } : {}),
      ...(o.wave === 5 ? { harmonics: o.harmonics } : {}),
      ...(o.wave === 5 && o.harmonicPhases ? { harmonic_phases: o.harmonicPhases } : {}),
    })),
    sub: {
      wave: SUB_WAVE_NAMES[p.subWave] ?? SUB_WAVE_NAMES[0],
      octave: p.subOctave,
      level: p.subLevel,
    },
    noise: p.noise,
    filter: {
      type: FILTER_TYPE_NAMES[p.filterType] ?? FILTER_TYPE_NAMES[0],
      cutoff_hz: p.cutoffHz,
      res: p.res,
      env_amount: p.envAmount,
      key_track: p.keyTrack,
      drive: p.drive,
    },
    amp_env: { a_ms: p.ampEnv.aMs, d_ms: p.ampEnv.dMs, s: p.ampEnv.s, r_ms: p.ampEnv.rMs },
    filter_env: { a_ms: p.filterEnv.aMs, d_ms: p.filterEnv.dMs, s: p.filterEnv.s, r_ms: p.filterEnv.rMs },
    lfos: p.lfos.map((l) => ({
      shape: LFO_SHAPE_NAMES[l.shape] ?? LFO_SHAPE_NAMES[0],
      rate_hz: l.rateHz,
      sync: LFO_SYNC_NAMES[l.sync] ?? LFO_SYNC_NAMES[0],
      dest: LFO_DEST_NAMES[l.dest] ?? LFO_DEST_NAMES[0],
      amount: l.amount,
      delay_ms: l.delayMs,
      ...(l.keytrack ? { keytrack: true } : {}),
    })),
    glide_ms: p.glideMs,
    mono: p.mono,
    velocity_to: { amp: p.velToAmp, cutoff: p.velToCutoff },
    fx: {
      chorus: { on: p.chorusOn, rate_hz: p.chorusRate, depth_ms: p.chorusDepth, mix: p.chorusMix },
      delay: { on: p.delayOn, time_ms: p.delayMs, feedback: p.delayFb, mix: p.delayMix },
    },
    ir: {
      name: p.irName,
      source: p.irSource,
      ref: p.irRef,
      mix: p.irMix,
      blend: p.irBlend,
      pre_gain_db: p.irPreGainDb,
    },
    mix: { gain_db: p.outGainDb, pan: p.outPan, limit_db: p.limitDb },
    analogue: { voice: p.analogueVoice, amount: p.analogueAmount },
    modules: {
      br108: {
        on: p.modules.br108.on, channel: p.modules.br108.channel, colour: p.modules.br108.colour, warmth: p.modules.br108.warmth,
        lo_db: p.modules.br108.loDb, mid_db: p.modules.br108.midDb, hi_db: p.modules.br108.hiDb, mid_idx: p.modules.br108.midIdx, drive: p.modules.br108.drive,
      },
      octave: { on: p.modules.octave.on, dir: p.modules.octave.dir, mix: p.modules.octave.mix },
      fuzz: { on: p.modules.fuzz.on, amount: p.modules.fuzz.amount, bite: p.modules.fuzz.bite, low: p.modules.fuzz.low, body: p.modules.fuzz.body, level_db: p.modules.fuzz.levelDb },
      crush: { on: p.modules.crush.on, bits: p.modules.crush.bits, rate: p.modules.crush.rate },
      formant: {
        on: p.modules.formant.on, vowel_a: p.modules.formant.vowelA, vowel_b: p.modules.formant.vowelB,
        morph: p.modules.formant.morph, amount: p.modules.formant.amount, res: p.modules.formant.res,
      },
      flange: { on: p.modules.flange.on, amount: p.modules.flange.amount, rate_hz: p.modules.flange.rateHz },
      phaser: { on: p.modules.phaser.on, amount: p.modules.phaser.amount, rate_hz: p.modules.phaser.rateHz },
    },
    post: { on: p.postOn },
    slots: p.slots.map((s) => {
      const o: Record<string, unknown> = { kind: s.kind, ref: s.ref, label: s.label };
      if (s.locked) o.locked = true;
      if (s.bypassed) o.bypassed = true;
      if (s.kind === 'fx' && s.position >= 0) o.position = s.position;
      if (s.kind === 'param') o.param = s.ref; // schema-1 readers still work
      return o;
    }),
    links: p.links.map((l) => ({ source: l.source, target: l.target, depth: l.depth, on: l.on })),
    controls: p.controls.map((c) => {
      const o: Record<string, unknown> = {
        id: c.id,
        label: c.label,
        unit: c.unit,
        min: c.min,
        max: c.max,
        default: c.def,
        on: c.on,
      };
      if (c.tip) o.tip = c.tip;
      o.maps = c.maps.map((m) => ({ target: m.target, scale: m.scale, ...(m.off ? { off: true } : {}), ...(Math.abs(m.bake) > 1.0e-6 ? { bake: m.bake } : {}) }));
      return o;
    }),
    values: { ...p.values },
    schema: granular ? GRANULAR_SCHEMA_VERSION : SCHEMA_VERSION, // toVar always stamps the current version -- see file header note
  };
  return carryThrough(out, p.extra);
}

/** Puts back what the port does not model: every key of `extra` that `out` did not write, at any
 *  depth of plain objects. Lists are never merged (oscs, lfos, slots, links and controls are modelled
 *  in full above), so a slot the caller removed stays removed. */
function carryThrough(out: Record<string, unknown>, extra: Record<string, unknown>): Record<string, unknown> {
  for (const [k, v] of Object.entries(extra)) {
    if (!(k in out)) out[k] = structuredClone(v);
    else if (isObject(out[k]) && isObject(v)) carryThrough(out[k] as Record<string, unknown>, v);
  }
  return out;
}

/** Parse then immediately re-serialize: the canonicalisation step design_patch,
 *  set_param, add_slot/remove_slot etc. all share. */
export function canonicalize(input: unknown): Record<string, unknown> {
  return serializePatch(parsePatch(input));
}

export { clamp };
