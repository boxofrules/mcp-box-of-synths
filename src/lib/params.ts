// A TypeScript port of bos_synth::ParamRegistry (Source/SynthParams.h). The metadata
// (id/label/group/kind/min/max/default/unit/skew/choices) is loaded from
// data/params.generated.json (see scripts/extract-params.mjs, which parses the real
// registry constructor). The get/set *behaviour* -- what each id actually reads and
// writes on a patch -- isn't data, so it's hand-written here, transliterated directly
// from each ParamDef's get/set lambdas in SynthParams.h.
import { readFileSync } from 'node:fs';
import { PARAMS_JSON_PATH } from './paths.js';
import {
  clamp, type InternalPatch, type EnvSpec,
  FILTER2_ROUTING_NAMES, FILTER2_TYPE_NAMES, LFO_DEST_NAMES, LFO_SHAPE_NAMES, LFO_SYNC_NAMES,
  PITCH_ENV_DEST_NAMES, VOWEL_NAMES, WAVE_NAMES, WIDTH_MODE_NAMES,
} from './recipe.js';

export type ParamKind = 'float' | 'int' | 'choice' | 'bool';

export interface ParamMeta {
  id: string;
  label: string;
  group: string;
  kind: ParamKind;
  min: number;
  max: number;
  default: number;
  unit?: string;
  skew?: number;
  choices?: string[];
}

export interface ParamDef extends ParamMeta {
  get(p: InternalPatch): number;
  set(p: InternalPatch, v: number): void;
  /** For `choice` kinds: the lowercase strings actually written into recipe JSON, in
   *  the same order as `choices` (the display labels). Lets set_param accept either
   *  ("LP24" or "lp24") for a choice value. */
  rawValues?: readonly string[];
}

let cachedMeta: ParamMeta[] | undefined;
function loadMeta(): ParamMeta[] {
  if (!cachedMeta) {
    const raw = JSON.parse(readFileSync(PARAMS_JSON_PATH, 'utf8')) as { params: ParamMeta[] };
    cachedMeta = raw.params;
  }
  return cachedMeta;
}

// ---------------------------------------------------------------- accessor factories

function oscAccessors(n: 1 | 2 | 3): Record<string, Omit<ParamDef, keyof ParamMeta>> {
  const i = n - 1;
  return {
    [`osc${n}.wave`]: {
      get: (p) => p.oscs[i].wave,
      set: (p, v) => (p.oscs[i].wave = clamp(Math.round(v), 0, WAVE_NAMES.length - 1)),
      rawValues: WAVE_NAMES,
    },
    [`osc${n}.octave`]: { get: (p) => p.oscs[i].octave, set: (p, v) => (p.oscs[i].octave = clamp(Math.round(v), -3, 3)) },
    [`osc${n}.detune_cents`]: { get: (p) => p.oscs[i].detuneCents, set: (p, v) => (p.oscs[i].detuneCents = v) },
    [`osc${n}.pw`]: { get: (p) => p.oscs[i].pw, set: (p, v) => (p.oscs[i].pw = v) },
    [`osc${n}.level`]: { get: (p) => p.oscs[i].level, set: (p, v) => (p.oscs[i].level = v) },
    [`osc${n}.unison`]: { get: (p) => p.oscs[i].unison, set: (p, v) => (p.oscs[i].unison = clamp(Math.round(v), 1, 7)) },
    [`osc${n}.unison_detune_cents`]: {
      get: (p) => p.oscs[i].unisonDetuneCents,
      set: (p, v) => (p.oscs[i].unisonDetuneCents = Math.max(0, v)),
    },
    [`osc${n}.ratio`]: { get: (p) => p.oscs[i].ratio, set: (p, v) => (p.oscs[i].ratio = clamp(v, 0.01, 32)) },
    [`osc${n}.fm_from`]: {
      get: (p) => p.oscs[i].fmFrom,
      set: (p, v) => (p.oscs[i].fmFrom = clamp(Math.round(v), 0, 3)),
      rawValues: ['none', 'osc 1', 'osc 2', 'osc 3'],
    },
    [`osc${n}.fm_index`]: { get: (p) => p.oscs[i].fmIndex, set: (p, v) => (p.oscs[i].fmIndex = clamp(v, 0, 12)) },
    [`osc${n}.fm_env`]: { get: (p) => p.oscs[i].fmEnv, set: (p, v) => (p.oscs[i].fmEnv = clamp(v, 0, 1)) },
    [`osc${n}.feedback`]: { get: (p) => p.oscs[i].feedback, set: (p, v) => (p.oscs[i].feedback = clamp(v, 0, 1)) },
    // 15 Sep 2026 on. Sync and ring take the oscillator before, so oscillator one has neither.
    ...(n > 1
      ? {
          [`osc${n}.sync`]: { get: (p: InternalPatch) => (p.oscs[i].sync ? 1 : 0), set: (p: InternalPatch, v: number) => (p.oscs[i].sync = v > 0.5) },
          [`osc${n}.ring`]: { get: (p: InternalPatch) => (p.oscs[i].ring ? 1 : 0), set: (p: InternalPatch, v: number) => (p.oscs[i].ring = v > 0.5) },
        }
      : {}),
    [`osc${n}.invert`]: { get: (p) => (p.oscs[i].invert ? 1 : 0), set: (p, v) => (p.oscs[i].invert = v > 0.5) },
    [`osc${n}.morph`]: { get: (p) => p.oscs[i].morph, set: (p, v) => (p.oscs[i].morph = clamp(v, 0, 1)) },
    [`osc${n}.morph_to`]: {
      get: (p) => p.oscs[i].morphTo,
      set: (p, v) => (p.oscs[i].morphTo = clamp(Math.round(v), 0, 4)),
      rawValues: WAVE_NAMES.slice(0, 5),
    },
  };
}

function lfoAccessors(n: 1 | 2 | 3): Record<string, Omit<ParamDef, keyof ParamMeta>> {
  const i = n - 1;
  return {
    [`lfo${n}.shape`]: {
      get: (p) => p.lfos[i].shape,
      set: (p, v) => (p.lfos[i].shape = clamp(Math.round(v), 0, LFO_SHAPE_NAMES.length - 1)),
      rawValues: LFO_SHAPE_NAMES,
    },
    [`lfo${n}.rate_hz`]: { get: (p) => p.lfos[i].rateHz, set: (p, v) => (p.lfos[i].rateHz = clamp(v, 0.02, 40)) },
    [`lfo${n}.dest`]: {
      get: (p) => p.lfos[i].dest,
      set: (p, v) => (p.lfos[i].dest = clamp(Math.round(v), 0, LFO_DEST_NAMES.length - 1)),
      rawValues: LFO_DEST_NAMES,
    },
    [`lfo${n}.amount`]: { get: (p) => p.lfos[i].amount, set: (p, v) => (p.lfos[i].amount = clamp(v, 0, 1)) },
    [`lfo${n}.delay_ms`]: { get: (p) => p.lfos[i].delayMs, set: (p, v) => (p.lfos[i].delayMs = Math.max(0, v)) },
    [`lfo${n}.sync`]: {
      get: (p) => p.lfos[i].sync,
      set: (p, v) => (p.lfos[i].sync = clamp(Math.round(v), 0, LFO_SYNC_NAMES.length - 1)),
      rawValues: LFO_SYNC_NAMES,
    },
    [`lfo${n}.keytrack`]: { get: (p) => (p.lfos[i].keytrack ? 1 : 0), set: (p, v) => (p.lfos[i].keytrack = v > 0.5) },
  };
}

function envAccessors(which: 'amp_env' | 'filter_env'): Record<string, Omit<ParamDef, keyof ParamMeta>> {
  const sel = (p: InternalPatch): EnvSpec => (which === 'amp_env' ? p.ampEnv : p.filterEnv);
  return {
    [`${which}.a_ms`]: { get: (p) => sel(p).aMs, set: (p, v) => (sel(p).aMs = Math.max(0.5, v)) },
    [`${which}.d_ms`]: { get: (p) => sel(p).dMs, set: (p, v) => (sel(p).dMs = Math.max(5, v)) },
    [`${which}.s`]: { get: (p) => sel(p).s, set: (p, v) => (sel(p).s = clamp(v, 0, 1)) },
    [`${which}.r_ms`]: { get: (p) => sel(p).rMs, set: (p, v) => (sel(p).rMs = Math.max(5, v)) },
  };
}

const TOP_LEVEL: Record<string, Omit<ParamDef, keyof ParamMeta>> = {
  'oscs.count': {
    get: (p) => p.numOscs,
    set: (p, v) => (p.numOscs = clamp(Math.round(v), 1, 3)),
  },
  'sub.wave': {
    get: (p) => p.subWave,
    set: (p, v) => (p.subWave = v > 0.5 ? 1 : 0),
    rawValues: ['square', 'sine'],
  },
  'sub.octave': { get: (p) => p.subOctave, set: (p, v) => (p.subOctave = clamp(Math.round(v), -2, 0)) },
  'sub.level': { get: (p) => p.subLevel, set: (p, v) => (p.subLevel = clamp(v, 0, 1)) },
  noise: { get: (p) => p.noise, set: (p, v) => (p.noise = clamp(v, 0, 1)) },

  'filter.type': {
    get: (p) => p.filterType,
    set: (p, v) => (p.filterType = clamp(Math.round(v), 0, 3)),
    rawValues: ['lp24', 'lp12', 'hp12', 'bp12'],
  },
  'filter.cutoff_hz': { get: (p) => p.cutoffHz, set: (p, v) => (p.cutoffHz = clamp(v, 30, 18000)) },
  'filter.res': { get: (p) => p.res, set: (p, v) => (p.res = clamp(v, 0, 0.98)) },
  'filter.env_amount': { get: (p) => p.envAmount, set: (p, v) => (p.envAmount = clamp(v, -1, 1)) },
  'filter.key_track': { get: (p) => p.keyTrack, set: (p, v) => (p.keyTrack = clamp(v, 0, 1)) },
  'filter.drive': { get: (p) => p.drive, set: (p, v) => (p.drive = clamp(v, 0, 1)) },

  glide_ms: { get: (p) => p.glideMs, set: (p, v) => (p.glideMs = Math.max(0, v)) },
  mono: { get: (p) => (p.mono ? 1 : 0), set: (p, v) => (p.mono = v > 0.5) },
  'velocity_to.amp': { get: (p) => p.velToAmp, set: (p, v) => (p.velToAmp = clamp(v, 0, 1)) },
  'velocity_to.cutoff': { get: (p) => p.velToCutoff, set: (p, v) => (p.velToCutoff = clamp(v, 0, 1)) },

  'fx.chorus.on': { get: (p) => (p.chorusOn ? 1 : 0), set: (p, v) => (p.chorusOn = v > 0.5) },
  'fx.chorus.rate_hz': { get: (p) => p.chorusRate, set: (p, v) => (p.chorusRate = clamp(v, 0.05, 8)) },
  'fx.chorus.depth_ms': { get: (p) => p.chorusDepth, set: (p, v) => (p.chorusDepth = clamp(v, 0.2, 12)) },
  'fx.chorus.mix': { get: (p) => p.chorusMix, set: (p, v) => (p.chorusMix = clamp(v, 0, 1)) },

  'fx.delay.on': { get: (p) => (p.delayOn ? 1 : 0), set: (p, v) => (p.delayOn = v > 0.5) },
  'fx.delay.time_ms': { get: (p) => p.delayMs, set: (p, v) => (p.delayMs = clamp(v, 10, 2000)) },
  'fx.delay.feedback': { get: (p) => p.delayFb, set: (p, v) => (p.delayFb = clamp(v, 0, 0.95)) },
  'fx.delay.mix': { get: (p) => p.delayMix, set: (p, v) => (p.delayMix = clamp(v, 0, 1)) },

  'ir.mix': { get: (p) => p.irMix, set: (p, v) => (p.irMix = clamp(v, 0, 1)) },
  'ir.blend': { get: (p) => p.irBlend, set: (p, v) => (p.irBlend = clamp(v, 0, 1)) },
  // NB: the registry id is "ir.pre_gain" but the recipe JSON field is "ir.pre_gain_db"
  // (SynthParams.h vs SynthRecipe.h disagree on the name for the same value) --
  // preserved as-is rather than silently reconciled.
  'ir.pre_gain': { get: (p) => p.irPreGainDb, set: (p, v) => (p.irPreGainDb = clamp(v, -24, 24)) },

  // the mix block and the modules after the voices (SynthParams.h, 5-6 Sep 2026)
  'mix.gain_db': { get: (p) => p.outGainDb, set: (p, v) => (p.outGainDb = clamp(v, -36, 12)) },
  'mix.pan': { get: (p) => p.outPan, set: (p, v) => (p.outPan = clamp(v, -1, 1)) },
  'mix.limit_db': { get: (p) => p.limitDb, set: (p, v) => (p.limitDb = clamp(v, -24, 0)) },

  // the registry counts voices 1..20; the recipe stores 0..19 (the same shift as fx.br108.channel)
  'analogue.voice': { get: (p) => p.analogueVoice + 1, set: (p, v) => (p.analogueVoice = clamp(Math.round(v) - 1, 0, 19)) },
  'analogue.amount': { get: (p) => p.analogueAmount, set: (p, v) => (p.analogueAmount = clamp(Math.round(v), 0, 100)) },

  'fx.br108.on': { get: (p) => (p.modules.br108.on ? 1 : 0), set: (p, v) => (p.modules.br108.on = v > 0.5) },
  // the registry counts channels 1..20; the recipe stores 0..19
  'fx.br108.channel': { get: (p) => p.modules.br108.channel + 1, set: (p, v) => (p.modules.br108.channel = clamp(Math.round(v) - 1, 0, 19)) },
  'fx.br108.colour': { get: (p) => p.modules.br108.colour, set: (p, v) => (p.modules.br108.colour = clamp(v, 0, 200)) },
  'fx.br108.warmth': { get: (p) => p.modules.br108.warmth, set: (p, v) => (p.modules.br108.warmth = clamp(v, 0, 100)) },
  'fx.br108.lo_db': { get: (p) => p.modules.br108.loDb, set: (p, v) => (p.modules.br108.loDb = clamp(v, -16, 16)) },
  'fx.br108.mid_db': { get: (p) => p.modules.br108.midDb, set: (p, v) => (p.modules.br108.midDb = clamp(v, -16, 16)) },
  'fx.br108.mid_hz': { get: (p) => p.modules.br108.midIdx, set: (p, v) => (p.modules.br108.midIdx = clamp(Math.round(v), 0, 5)), rawValues: ['350', '700', '1600', '3200', '4800', '7200'] },
  'fx.br108.hi_db': { get: (p) => p.modules.br108.hiDb, set: (p, v) => (p.modules.br108.hiDb = clamp(v, -16, 16)) },
  'fx.br108.drive': { get: (p) => p.modules.br108.drive, set: (p, v) => (p.modules.br108.drive = clamp(v, 0, 100)) },

  'fx.octave.on': { get: (p) => (p.modules.octave.on ? 1 : 0), set: (p, v) => (p.modules.octave.on = v > 0.5) },
  'fx.octave.dir': { get: (p) => p.modules.octave.dir, set: (p, v) => (p.modules.octave.dir = v > 0.5 ? 1 : 0), rawValues: ['down', 'up'] },
  // one two-sided dial (6 Sep 2026): left of centre an octave down (100..0 %), right an octave up (0..100 %)
  'fx.octave.mix': {
    get: (p) => (p.modules.octave.dir === 0 ? -p.modules.octave.mix : p.modules.octave.mix),
    set: (p, v) => { p.modules.octave.dir = v < 0 ? 0 : 1; p.modules.octave.mix = clamp(Math.abs(v), 0, 1); },
  },

  'fx.fuzz.on': { get: (p) => (p.modules.fuzz.on ? 1 : 0), set: (p, v) => (p.modules.fuzz.on = v > 0.5) },
  'fx.fuzz.amount': { get: (p) => p.modules.fuzz.amount, set: (p, v) => (p.modules.fuzz.amount = clamp(v, 0, 3)) },
  'fx.fuzz.bite': { get: (p) => p.modules.fuzz.bite, set: (p, v) => (p.modules.fuzz.bite = clamp(v, -1, 1)) },
  'fx.fuzz.low': { get: (p) => p.modules.fuzz.low, set: (p, v) => (p.modules.fuzz.low = clamp(v, -1, 1)) },
  'fx.fuzz.body': { get: (p) => p.modules.fuzz.body, set: (p, v) => (p.modules.fuzz.body = clamp(v, 0, 4)) },
  'fx.fuzz.level_db': { get: (p) => p.modules.fuzz.levelDb, set: (p, v) => (p.modules.fuzz.levelDb = clamp(v, -12, 12)) },

  'fx.crush.on': { get: (p) => (p.modules.crush.on ? 1 : 0), set: (p, v) => (p.modules.crush.on = v > 0.5) },
  'fx.crush.bits': { get: (p) => p.modules.crush.bits, set: (p, v) => (p.modules.crush.bits = clamp(v, 2, 16)) },
  'fx.crush.rate': { get: (p) => p.modules.crush.rate, set: (p, v) => (p.modules.crush.rate = clamp(v, 1, 40)) },

  'fx.flange.on': { get: (p) => (p.modules.flange.on ? 1 : 0), set: (p, v) => (p.modules.flange.on = v > 0.5) },
  'fx.flange.amount': { get: (p) => p.modules.flange.amount, set: (p, v) => (p.modules.flange.amount = clamp(v, 0, 1)) },
  'fx.flange.rate_hz': { get: (p) => p.modules.flange.rateHz, set: (p, v) => (p.modules.flange.rateHz = clamp(v, 0.05, 5)) },

  'fx.phaser.on': { get: (p) => (p.modules.phaser.on ? 1 : 0), set: (p, v) => (p.modules.phaser.on = v > 0.5) },
  'fx.phaser.amount': { get: (p) => p.modules.phaser.amount, set: (p, v) => (p.modules.phaser.amount = clamp(v, 0, 1)) },
  'fx.phaser.rate_hz': { get: (p) => p.modules.phaser.rateHz, set: (p, v) => (p.modules.phaser.rateHz = clamp(v, 0.05, 5)) },
};

// ---------------------------------------------------------------- the newer parameters
//
// Everything the app added after schema 2 that recipe.ts does not model field by field lives in the
// patch's `extra` tree (see InternalPatch.extra) under the same keys the app's toVar writes. These
// accessors read and write there by path. Where the app leaves a key out at its default, a read
// falls back to the registry's default, and a write always stores the value (the app reads either).

type Behaviour = Omit<ParamDef, keyof ParamMeta>;
function at(p: InternalPatch, path: readonly string[], create: boolean): Record<string, unknown> | undefined {
  let o: Record<string, unknown> = p.extra;
  for (const k of path) {
    const next = o[k];
    if (typeof next === 'object' && next !== null && !Array.isArray(next)) o = next as Record<string, unknown>;
    else if (create) o = o[k] = {};
    else return undefined;
  }
  return o;
}
const numAt = (path: string, def: number, lo = -Infinity, hi = Infinity): Behaviour => {
  const keys = path.split('.'); const leaf = keys.pop() as string;
  return {
    get: (p) => { const v = at(p, keys, false)?.[leaf]; return typeof v === 'number' && Number.isFinite(v) ? v : def; },
    set: (p, v) => { (at(p, keys, true) as Record<string, unknown>)[leaf] = clamp(v, lo, hi); },
  };
};
const boolAt = (path: string, def: boolean): Behaviour => {
  const keys = path.split('.'); const leaf = keys.pop() as string;
  return {
    get: (p) => { const v = at(p, keys, false)?.[leaf]; return (typeof v === 'boolean' ? v : def) ? 1 : 0; },
    set: (p, v) => { (at(p, keys, true) as Record<string, unknown>)[leaf] = v > 0.5; },
  };
};
/** A choice the recipe stores as a word. `names[i]` is the word for index i. */
const wordAt = (path: string, names: readonly string[], def: number): Behaviour => {
  const keys = path.split('.'); const leaf = keys.pop() as string;
  return {
    get: (p) => { const v = at(p, keys, false)?.[leaf]; const i = typeof v === 'string' ? names.indexOf(v.toLowerCase()) : -1; return i === -1 ? def : i; },
    set: (p, v) => { (at(p, keys, true) as Record<string, unknown>)[leaf] = names[clamp(Math.round(v), 0, names.length - 1)]; },
    rawValues: names,
  };
};

const NEWER: Record<string, Behaviour> = {
  'filter.on': boolAt('filter.on', true),
  'filter2.on': boolAt('filter2.on', false),
  'filter2.type': wordAt('filter2.type', FILTER2_TYPE_NAMES, 0),
  'filter2.cutoff_hz': numAt('filter2.cutoff_hz', 200, 30, 18000),
  'filter2.res': numAt('filter2.res', 0.1, 0, 0.98),
  'filter2.key_track': numAt('filter2.key_track', 0, 0, 1),
  'filter2.routing': wordAt('filter2.routing', FILTER2_ROUTING_NAMES, 0),

  'pitch_env.a_ms': numAt('pitch_env.a_ms', 0, 0, 8000),
  'pitch_env.d_ms': numAt('pitch_env.d_ms', 150, 5, 12000),
  'pitch_env.s': numAt('pitch_env.s', 0, 0, 1),
  'pitch_env.r_ms': numAt('pitch_env.r_ms', 150, 5, 12000),
  'pitch_env.amount_semis': numAt('pitch_env.amount_semis', 0, -48, 48),
  'pitch_env.dest': wordAt('pitch_env.dest', PITCH_ENV_DEST_NAMES, 0),

  // the registry's names and the recipe's keys differ here: tune.semis is "transpose" and so on
  'tune.semis': numAt('transpose', 0, -24, 24),
  'tune.cents': numAt('tune_cents', 0, -100, 100),
  'tune.blend': numAt('tune_blend', 1, 0, 1),
  'voicing.bend_range': numAt('bend_range', 2, 0, 24),

  'fx.delay.sync': wordAt('fx.delay.sync', LFO_SYNC_NAMES, 0),
  'fx.blend': numAt('post.blend', 1, 0, 1),
  'mix.width': numAt('mix.width', 1, 0, 2),
  'mix.width_mode': wordAt('mix.width_mode', WIDTH_MODE_NAMES, 0),

  'fx.formant.on': { get: (p) => (p.modules.formant.on ? 1 : 0), set: (p, v) => (p.modules.formant.on = v > 0.5) },
  'fx.formant.vowel_a': {
    get: (p) => Math.max(0, VOWEL_NAMES.indexOf(String(p.modules.formant.vowelA).toLowerCase())),
    set: (p, v) => (p.modules.formant.vowelA = VOWEL_NAMES[clamp(Math.round(v), 0, VOWEL_NAMES.length - 1)]),
    rawValues: VOWEL_NAMES,
  },
  'fx.formant.vowel_b': {
    get: (p) => { const i = VOWEL_NAMES.indexOf(String(p.modules.formant.vowelB).toLowerCase()); return i === -1 ? 3 : i; },
    set: (p, v) => (p.modules.formant.vowelB = VOWEL_NAMES[clamp(Math.round(v), 0, VOWEL_NAMES.length - 1)]),
    rawValues: VOWEL_NAMES,
  },
  'fx.formant.morph': { get: (p) => p.modules.formant.morph, set: (p, v) => (p.modules.formant.morph = clamp(v, 0, 1)) },
  'fx.formant.amount': { get: (p) => p.modules.formant.amount, set: (p, v) => (p.modules.formant.amount = clamp(v, 0, 1)) },
  'fx.formant.res': { get: (p) => p.modules.formant.res, set: (p, v) => (p.modules.formant.res = clamp(v, 0, 1)) },
  'fx.formant.shift': numAt('modules.formant.shift', 0, -12, 12),

  'fx.comp.on': boolAt('modules.comp.on', false),
  'fx.comp.amount': numAt('modules.comp.amount', 0.3, 0, 1),
  'fx.comp.attack_ms': numAt('modules.comp.attack_ms', 5, 0.1, 200),
  'fx.comp.release_ms': numAt('modules.comp.release_ms', 120, 5, 2000),
  'fx.reverb.on': boolAt('modules.reverb.on', false),
  'fx.reverb.mix': numAt('modules.reverb.mix', 0.3, 0, 1),
  'fx.reverb.size': numAt('modules.reverb.size', 0.5, 0, 1),
  'fx.reverb.damp': numAt('modules.reverb.damp', 0.5, 0, 1),
  'fx.ott.on': boolAt('modules.ott.on', false),
  'fx.ott.depth': numAt('modules.ott.depth', 0.5, 0, 1),
  'fx.ott.time': numAt('modules.ott.time', 0.5, 0, 1),
  'fx.fold.on': boolAt('modules.fold.on', false),
  'fx.fold.amount': numAt('modules.fold.amount', 0.4, 0, 1),
  'fx.fold.shape': numAt('modules.fold.shape', 0, 0, 1),

  // granular: these only do anything on a sound whose "granular" block is enabled, which needs a file
  // the app holds; setting one never switches granular on
  'granular.root_midi': numAt('granular.root_midi', 60, 0, 127),
  'granular.grain_ms': numAt('granular.grain_ms', 80, 10, 500),
  'granular.density': numAt('granular.density', 20, 1, 100),
  'granular.scan': numAt('granular.scan', 0, 0, 1),
  'granular.spread': numAt('granular.spread', 0, 0, 1),
  'granular.pitch_spray': numAt('granular.pitch_spray', 0, 0, 12),
  'granular.reverse': numAt('granular.reverse', 0, 0, 1),
  'granular.speed': numAt('granular.speed', 0, -2, 2),
  'granular.jitter': numAt('granular.jitter', 0, 0, 1),
  'granular.window': numAt('granular.window', 0, 0, 3),
};

function buildBehaviours(): Record<string, Omit<ParamDef, keyof ParamMeta>> {
  return {
    ...oscAccessors(1),
    ...oscAccessors(2),
    ...oscAccessors(3),
    ...envAccessors('amp_env'),
    ...envAccessors('filter_env'),
    ...lfoAccessors(1),
    ...lfoAccessors(2),
    ...lfoAccessors(3),
    ...TOP_LEVEL,
    ...NEWER,
  };
}

let cachedRegistry: ParamDef[] | undefined;

export function allParams(): ParamDef[] {
  if (!cachedRegistry) {
    const behaviours = buildBehaviours();
    cachedRegistry = loadMeta().map((meta) => {
      const b = behaviours[meta.id];
      if (!b) throw new Error(`params.generated.json has id "${meta.id}" with no matching accessor in params.ts`);
      return { ...meta, ...b };
    });
  }
  return cachedRegistry;
}

export function findParam(id: string): ParamDef | undefined {
  return allParams().find((d) => d.id === id);
}

export function paramGroups(): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const d of allParams()) {
    if (!seen.has(d.group)) {
      seen.add(d.group);
      out.push(d.group);
    }
  }
  return out;
}

/** Resolve a set_param `value` (number, choice label/raw string, or boolean-ish) to
 *  the numeric form the registry's internal get/set closures use, honouring `kind`. */
export function resolveValue(def: ParamDef, value: unknown): number {
  if (def.kind === 'bool') {
    if (typeof value === 'boolean') return value ? 1 : 0;
    if (typeof value === 'number') return value > 0.5 ? 1 : 0;
    const s = String(value).trim().toLowerCase();
    return s === 'true' || s === '1' || s === 'on' || s === 'yes' ? 1 : 0;
  }
  if (def.kind === 'choice') {
    const choices = def.choices ?? [];
    if (typeof value === 'number') return clamp(Math.round(value), 0, Math.max(0, choices.length - 1));
    const s = String(value).trim().toLowerCase();
    let i = choices.findIndex((c) => c.toLowerCase() === s);
    if (i === -1 && def.rawValues) i = def.rawValues.findIndex((r) => r.toLowerCase() === s);
    if (i === -1) {
      const n = Number(s);
      i = Number.isFinite(n) ? n : 0;
    }
    return clamp(Math.round(i), 0, Math.max(0, choices.length - 1));
  }
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) throw new Error(`value for "${def.id}" is not a number: ${JSON.stringify(value)}`);
  return def.kind === 'int' ? clamp(Math.round(n), def.min, def.max) : clamp(n, def.min, def.max);
}
