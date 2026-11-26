// A TypeScript port of bos_synth::ParamRegistry (Source/SynthParams.h). The metadata
// (id/label/group/kind/min/max/default/unit/skew/choices) is loaded from
// data/params.generated.json (see scripts/extract-params.mjs, which parses the real
// registry constructor). The get/set *behaviour* -- what each id actually reads and
// writes on a patch -- isn't data, so it's hand-written here, transliterated directly
// from each ParamDef's get/set lambdas in SynthParams.h.
import { readFileSync } from 'node:fs';
import { PARAMS_JSON_PATH } from './paths.js';
import { clamp, type InternalPatch, type EnvSpec } from './recipe.js';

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
      set: (p, v) => (p.oscs[i].wave = clamp(Math.round(v), 0, 5)),
      rawValues: ['saw', 'square', 'pulse', 'tri', 'sine', 'harmonic'],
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
  };
}

function lfoAccessors(n: 1 | 2): Record<string, Omit<ParamDef, keyof ParamMeta>> {
  const i = n - 1;
  return {
    [`lfo${n}.shape`]: {
      get: (p) => p.lfos[i].shape,
      set: (p, v) => (p.lfos[i].shape = clamp(Math.round(v), 0, 4)),
      rawValues: ['tri', 'sine', 'square', 'saw', 'sh'],
    },
    [`lfo${n}.rate_hz`]: { get: (p) => p.lfos[i].rateHz, set: (p, v) => (p.lfos[i].rateHz = clamp(v, 0.02, 40)) },
    [`lfo${n}.dest`]: {
      get: (p) => p.lfos[i].dest,
      set: (p, v) => (p.lfos[i].dest = clamp(Math.round(v), 0, 3)),
      rawValues: ['pitch', 'cutoff', 'amp', 'pw'],
    },
    [`lfo${n}.amount`]: { get: (p) => p.lfos[i].amount, set: (p, v) => (p.lfos[i].amount = clamp(v, 0, 1)) },
    [`lfo${n}.delay_ms`]: { get: (p) => p.lfos[i].delayMs, set: (p, v) => (p.lfos[i].delayMs = Math.max(0, v)) },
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

  'analogue.voice': { get: (p) => p.analogueVoice, set: (p, v) => (p.analogueVoice = clamp(Math.round(v), 0, 19)) },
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

function buildBehaviours(): Record<string, Omit<ParamDef, keyof ParamMeta>> {
  return {
    ...oscAccessors(1),
    ...oscAccessors(2),
    ...oscAccessors(3),
    ...envAccessors('amp_env'),
    ...envAccessors('filter_env'),
    ...lfoAccessors(1),
    ...lfoAccessors(2),
    ...TOP_LEVEL,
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
