// Builds a real JSON Schema (2020-12) document for the Box Of Synths patch recipe,
// derived from Source/SynthRecipe.h's documented contract (the header comment block
// plus fromVar/toVar). Numeric bounds that SynthRecipe.h itself doesn't clamp at parse
// time (e.g. filter.cutoff_hz) are cross-referenced from the parameter registry
// (Source/SynthParams.h via params.generated.json), which SynthParams.h's own header
// comment names as "the website's schema docs" source for exactly this reason.
import { allParams, findParam } from './params.js';
import {
  CONTROL_TARGETS,
  FAMILIES,
  FILTER_TYPE_NAMES,
  FILTER2_ROUTING_NAMES,
  FILTER2_TYPE_NAMES,
  GRANULAR_SCHEMA_VERSION,
  LFO_COUNT,
  PITCH_ENV_DEST_NAMES,
  VOWEL_NAMES,
  WIDTH_MODE_NAMES,
  FX_REFS,
  LINK_SOURCES,
  LINK_TARGETS,
  SLOT_KINDS,
  IR_SOURCES,
  LFO_DEST_NAMES,
  LFO_SHAPE_NAMES,
  LFO_SYNC_NAMES,
  SCHEMA_VERSION,
  SUB_WAVE_NAMES,
  WAVE_NAMES,
} from './recipe.js';

void FX_REFS; // named in slotSchema's description; kept exported for callers
function numFrom(id: string, fallback: { min: number; max: number; default: number }) {
  const d = findParam(id);
  return d ? { minimum: d.min, maximum: d.max, default: d.default } : { ...fallback };
}

export function buildPatchSchema(): Record<string, unknown> {
  const oscN = (registryId: string, fallback: { min: number; max: number; default: number }) => numFrom(registryId, fallback);

  const oscSchema = {
    type: 'object',
    additionalProperties: false,
    properties: {
      wave: { type: 'string', enum: [...WAVE_NAMES], default: 'saw' },
      octave: { type: 'integer', ...oscN('osc1.octave', { min: -3, max: 3, default: 0 }) },
      detune_cents: { type: 'number', ...oscN('osc1.detune_cents', { min: -50, max: 50, default: 0 }) },
      pw: { type: 'number', ...oscN('osc1.pw', { min: 0.05, max: 0.95, default: 0.5 }) },
      level: { type: 'number', ...oscN('osc1.level', { min: 0, max: 1, default: 1 }) },
      unison: { type: 'integer', ...oscN('osc1.unison', { min: 1, max: 7, default: 1 }) },
      unison_detune_cents: {
        type: 'number',
        ...oscN('osc1.unison_detune_cents', { min: 0, max: 60, default: 10 }),
      },
      ratio: { type: 'number', ...oscN('osc1.ratio', { min: 0.25, max: 16, default: 1 }), description: 'Frequency multiplier on top of octave and cents: FM ratios like 2, 3.5 or 14.' },
      fm_from: { type: 'integer', ...oscN('osc1.fm_from', { min: 0, max: 3, default: 0 }), description: 'The oscillator (1-3) that phase-modulates this one; 0 none. A modulator with level 0 is silent but still modulates.' },
      fm_index: { type: 'number', ...oscN('osc1.fm_index', { min: 0, max: 12, default: 0 }), description: 'FM depth.' },
      fm_env: { type: 'number', ...oscN('osc1.fm_env', { min: 0, max: 1, default: 0 }), description: 'How much the filter envelope drives the FM depth.' },
      feedback: { type: 'number', ...oscN('osc1.feedback', { min: 0, max: 1, default: 0 }), description: 'Self phase-modulation: a sine turns saw-like as it rises.' },
      sync: { type: 'boolean', default: false, description: 'Hard-syncs this oscillator to the one before it.' },
      ring: { type: 'boolean', default: false, description: 'Ring-modulates this oscillator with the one before it.' },
      invert: { type: 'boolean', default: false, description: 'Flips the polarity of this oscillator.' },
      morph: { type: 'number', ...oscN('osc1.morph', { min: 0, max: 1, default: 0 }), description: 'Crossfade from wave to morph_to; 0 is wave alone.' },
      morph_to: { type: 'string', enum: [...WAVE_NAMES.slice(0, 5)], default: 'saw', description: 'The classic wave morph blends toward. Written only when morph is above 0.' },
      harmonics: { type: 'array', items: { type: 'number', minimum: 0, maximum: 1 }, maxItems: 16, description: 'For wave "harmonic": up to 16 partial levels, an additive oscillator.' },
      harmonic_phases: { type: 'array', items: { type: 'number' }, maxItems: 16, description: 'For wave "harmonic": a phase per partial.' },
    },
  };

  const envSchema = (prefix: 'amp_env' | 'filter_env', def: { a: number; d: number; s: number; r: number }) => ({
    type: 'object',
    additionalProperties: false,
    properties: {
      a_ms: { type: 'number', ...numFrom(`${prefix}.a_ms`, { min: 0.5, max: 8000, default: def.a }) },
      d_ms: { type: 'number', ...numFrom(`${prefix}.d_ms`, { min: 5, max: 12000, default: def.d }) },
      s: { type: 'number', ...numFrom(`${prefix}.s`, { min: 0, max: 1, default: def.s }) },
      r_ms: { type: 'number', ...numFrom(`${prefix}.r_ms`, { min: 5, max: 12000, default: def.r }) },
    },
  });

  const lfoSchema = {
    type: 'object',
    additionalProperties: false,
    properties: {
      shape: { type: 'string', enum: [...LFO_SHAPE_NAMES], default: 'tri' },
      rate_hz: { type: 'number', ...numFrom('lfo1.rate_hz', { min: 0.02, max: 40, default: 5 }) },
      sync: {
        type: 'string',
        enum: [...LFO_SYNC_NAMES],
        default: '',
        description: 'Note value that locks the LFO to the host tempo; "" is free-running at rate_hz.',
      },
      dest: { type: 'string', enum: [...LFO_DEST_NAMES], default: 'cutoff' },
      amount: { type: 'number', ...numFrom('lfo1.amount', { min: 0, max: 1, default: 0 }) },
      delay_ms: { type: 'number', ...numFrom('lfo1.delay_ms', { min: 0, max: 5000, default: 0 }) },
      keytrack: { type: 'boolean', default: false, description: 'The rate follows the played note.' },
    },
  };

  const controlSchema = {
    type: 'object',
    additionalProperties: false,
    required: ['id'],
    properties: {
      id: { type: 'string', minLength: 1, description: 'Macro control id, referenced by values{} and by maps[].target-adjacent osc/lfo1 shortcuts.' },
      label: { type: 'string', description: 'Defaults to id.toUpperCase() if omitted.' },
      unit: { type: 'string', default: '' },
      tip: { type: 'string', description: 'One plain sentence on what turning it up does to this sound (the designer writes it).' },
      min: { type: 'number', default: -1 },
      max: { type: 'number', default: 1 },
      default: { type: 'number', default: 0 },
      on: { type: 'boolean', default: true, description: 'When false, this macro is switched off and its maps do nothing (Patch::resolved()).' },
      maps: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            target: { type: 'string', enum: [...CONTROL_TARGETS] },
            scale: { type: 'number', default: 1 },
            off: { type: 'boolean', default: false, description: 'This one map is switched off.' },
            bake: { type: 'number', default: 0, description: 'An offset baked into the target when the macro is resolved.' },
          },
          required: ['target'],
        },
      },
    },
  };

  const slotSchema = {
    type: 'object',
    additionalProperties: false,
    description:
      'A slot on the row. kind "param": ref is a registry id (param carries the same id for schema-1 readers). ' +
      'kind "macro": ref is a controls[].id. kind "fx": ref is a post processing tile (see FX_REFS). ' +
      'locked slots survive a redesign.',
    properties: {
      kind: { type: 'string', enum: [...SLOT_KINDS], default: 'param' },
      ref: { type: 'string', description: 'A registry id, a controls[].id, or an fx tile ref, per kind.' },
      param: {
        type: 'string',
        description: 'Schema-1 spelling of ref for kind "param"; still accepted.',
        enum: allParams().map((p) => p.id),
      },
      label: { type: 'string' },
      locked: { type: 'boolean', default: false },
      bypassed: { type: 'boolean', default: false, description: 'kind "fx": the tile is bypassed.' },
      position: { type: 'integer', minimum: 0, description: 'kind "fx": the tile\'s place in the post chain; omitted when unplaced.' },
    },
  };
  const linkSchema = {
    type: 'object',
    additionalProperties: false,
    required: ['source', 'target'],
    description: 'A modulation wire. depth -1..1; a negative depth from "sidechain" is the ducking the pink arc shows.',
    properties: {
      source: { type: 'string', description: 'One of LINK_SOURCES, "macro:<id>" or "row:<n>".', examples: [...LINK_SOURCES] },
      target: { type: 'string', enum: [...LINK_TARGETS] },
      depth: { type: 'number', minimum: -1, maximum: 1, default: 0.3 },
      on: { type: 'boolean', default: true },
    },
  };
  const onOff = { type: 'boolean', default: false };
  const modulesSchema = {
    type: 'object',
    additionalProperties: false,
    description: 'The modules after the voices (POST PROCESSING). Additive, never essential.',
    properties: {
      br108: {
        type: 'object', additionalProperties: false,
        properties: {
          on: onOff, channel: { type: 'integer', minimum: 0, maximum: 19, default: 0 },
          colour: { type: 'number', ...numFrom('fx.br108.colour', { min: 0, max: 200, default: 100 }) },
          warmth: { type: 'number', ...numFrom('fx.br108.warmth', { min: 0, max: 100, default: 0 }) },
          lo_db: { type: 'number', minimum: -16, maximum: 16, default: 0 }, mid_db: { type: 'number', minimum: -16, maximum: 16, default: 0 },
          hi_db: { type: 'number', minimum: -16, maximum: 16, default: 0 }, mid_idx: { type: 'integer', minimum: 0, maximum: 5, default: 2 },
          drive: { type: 'number', ...numFrom('fx.br108.drive', { min: 0, max: 100, default: 0 }) },
        },
      },
      octave: {
        type: 'object', additionalProperties: false,
        properties: { on: onOff, dir: { type: 'integer', enum: [0, 1], default: 0, description: '0 = an octave down, 1 = up' }, mix: { type: 'number', minimum: 0, maximum: 1, default: 0.5 } },
      },
      fuzz: {
        type: 'object', additionalProperties: false,
        properties: {
          on: onOff, amount: { type: 'number', ...numFrom('fx.fuzz.amount', { min: 0, max: 3, default: 1 }) },
          bite: { type: 'number', minimum: -1, maximum: 1, default: 0 }, low: { type: 'number', minimum: -1, maximum: 1, default: 0 },
          body: { type: 'number', minimum: 0, maximum: 4, default: 0 }, level_db: { type: 'number', minimum: -12, maximum: 12, default: 0 },
        },
      },
      crush: {
        type: 'object', additionalProperties: false,
        properties: { on: onOff, bits: { type: 'number', ...numFrom('fx.crush.bits', { min: 2, max: 16, default: 8 }) }, rate: { type: 'number', ...numFrom('fx.crush.rate', { min: 1, max: 40, default: 4 }) } },
      },
      formant: {
        type: 'object', additionalProperties: false,
        description: 'A bank of three vowel peaks after the filter. Sweep morph with an LFO (dest "formant") for a talking, vowel or "yoi" growl.',
        properties: {
          on: { ...onOff, description: 'Switches the formant bank on.' },
          vowel_a: { type: 'string', enum: [...VOWEL_NAMES], default: 'a', description: 'First formant vowel.' },
          vowel_b: { type: 'string', enum: [...VOWEL_NAMES], default: 'o', description: 'Second formant vowel.' },
          morph: { type: 'number', minimum: 0, maximum: 1, default: 0, description: 'Slides the peaks from vowel_a (0) to vowel_b (1).' },
          amount: { type: 'number', minimum: 0, maximum: 1, default: 1, description: 'Wet mix.' },
          res: { type: 'number', minimum: 0, maximum: 1, default: 0.6, description: "Peaks' sharpness: Q ~2 at 0, ~12 at 1." },
          shift: { type: 'number', ...numFrom('fx.formant.shift', { min: -1, max: 1, default: 0 }), description: 'Moves all three peaks up or down.' },
        },
      },
      flange: {
        type: 'object', additionalProperties: false,
        properties: { on: onOff, amount: { type: 'number', minimum: 0, maximum: 1, default: 0.5 }, rate_hz: { type: 'number', minimum: 0.05, maximum: 5, default: 0.3 } },
      },
      phaser: {
        type: 'object', additionalProperties: false,
        properties: { on: onOff, amount: { type: 'number', minimum: 0, maximum: 1, default: 0.5 }, rate_hz: { type: 'number', minimum: 0.05, maximum: 5, default: 0.5 } },
      },
      comp: {
        type: 'object', additionalProperties: false,
        properties: {
          on: onOff,
          amount: { type: 'number', ...numFrom('fx.comp.amount', { min: 0, max: 1, default: 0.5 }) },
          attack_ms: { type: 'number', ...numFrom('fx.comp.attack_ms', { min: 0.1, max: 100, default: 10 }) },
          release_ms: { type: 'number', ...numFrom('fx.comp.release_ms', { min: 10, max: 1000, default: 100 }) },
        },
      },
      reverb: {
        type: 'object', additionalProperties: false,
        properties: {
          on: onOff,
          mix: { type: 'number', ...numFrom('fx.reverb.mix', { min: 0, max: 1, default: 0.3 }) },
          size: { type: 'number', ...numFrom('fx.reverb.size', { min: 0, max: 1, default: 0.5 }) },
          damp: { type: 'number', ...numFrom('fx.reverb.damp', { min: 0, max: 1, default: 0.5 }) },
        },
      },
      ott: {
        type: 'object', additionalProperties: false,
        properties: {
          on: onOff,
          depth: { type: 'number', ...numFrom('fx.ott.depth', { min: 0, max: 1, default: 0.5 }) },
          time: { type: 'number', ...numFrom('fx.ott.time', { min: 0, max: 1, default: 0.5 }) },
        },
      },
      fold: {
        type: 'object', additionalProperties: false,
        properties: {
          on: onOff,
          amount: { type: 'number', ...numFrom('fx.fold.amount', { min: 0, max: 1, default: 0 }) },
          shape: { type: 'number', ...numFrom('fx.fold.shape', { min: 0, max: 1, default: 0 }) },
        },
      },
    },
  };

  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    $id: 'https://boxofrules.com/schemas/box-of-synths-patch.json',
    title: 'Box Of Synths Patch',
    description:
      'A Box Of Synths synth patch recipe (bos_synth::Patch, Source/SynthRecipe.h). The engine renders this; ' +
      'the parameter registry (list_params) names every field this schema also bounds.',
    type: 'object',
    // the app carries keys this schema does not name (a designer's note, sournd slots), and so does
    // this server: validate_patch and canonicalize accept and keep them
    additionalProperties: true,
    properties: {
      schema: {
        type: 'integer',
        enum: [SCHEMA_VERSION, GRANULAR_SCHEMA_VERSION],
        default: SCHEMA_VERSION,
        description:
          'Recipe schema version, bumped whenever the contract changes so a reader can migrate. ' +
          `Serialized patches carry ${SCHEMA_VERSION}, or ${GRANULAR_SCHEMA_VERSION} when granular.enabled is true.`,
      },
      name: { type: 'string', default: 'Init' },
      family: { type: 'string', default: 'lead', description: 'A label; any word is accepted.', examples: [...FAMILIES] },
      oscs: {
        type: 'array',
        description: 'Up to 3 oscillators. Array length becomes the patch\'s active oscillator count.',
        minItems: 1,
        maxItems: 3,
        items: oscSchema,
      },
      sub: {
        type: 'object',
        additionalProperties: false,
        properties: {
          wave: { type: 'string', enum: [...SUB_WAVE_NAMES], default: 'square' },
          octave: { type: 'integer', ...numFrom('sub.octave', { min: -2, max: 0, default: -1 }) },
          level: { type: 'number', ...numFrom('sub.level', { min: 0, max: 1, default: 0 }) },
        },
      },
      noise: { type: 'number', ...numFrom('noise', { min: 0, max: 1, default: 0 }) },
      filter: {
        type: 'object',
        additionalProperties: false,
        properties: {
          type: { type: 'string', enum: [...FILTER_TYPE_NAMES], default: 'lp24' },
          on: { type: 'boolean', default: true, description: 'false bypasses the filter.' },
          cutoff_hz: { type: 'number', ...numFrom('filter.cutoff_hz', { min: 30, max: 18000, default: 4000 }) },
          res: { type: 'number', ...numFrom('filter.res', { min: 0, max: 0.98, default: 0.1 }) },
          env_amount: { type: 'number', ...numFrom('filter.env_amount', { min: -1, max: 1, default: 0 }) },
          key_track: { type: 'number', ...numFrom('filter.key_track', { min: 0, max: 1, default: 0.5 }) },
          drive: { type: 'number', ...numFrom('filter.drive', { min: 0, max: 1, default: 0 }) },
        },
      },
      filter2: {
        type: 'object',
        additionalProperties: false,
        description: 'A second filter, in series or in parallel with the first.',
        properties: {
          on: { type: 'boolean', default: false },
          type: { type: 'string', enum: [...FILTER2_TYPE_NAMES], default: FILTER2_TYPE_NAMES[0] },
          cutoff_hz: { type: 'number', ...numFrom('filter2.cutoff_hz', { min: 30, max: 18000, default: 200 }) },
          res: { type: 'number', ...numFrom('filter2.res', { min: 0, max: 0.98, default: 0.1 }) },
          key_track: { type: 'number', ...numFrom('filter2.key_track', { min: 0, max: 1, default: 0 }) },
          routing: { type: 'string', enum: [...FILTER2_ROUTING_NAMES], default: FILTER2_ROUTING_NAMES[0] },
        },
      },
      pitch_env: {
        type: 'object',
        additionalProperties: false,
        description: 'A pitch envelope sent to one destination.',
        properties: {
          a_ms: { type: 'number', ...numFrom('pitch_env.a_ms', { min: 0.5, max: 8000, default: 0.5 }) },
          d_ms: { type: 'number', ...numFrom('pitch_env.d_ms', { min: 5, max: 12000, default: 100 }) },
          s: { type: 'number', ...numFrom('pitch_env.s', { min: 0, max: 1, default: 0 }) },
          r_ms: { type: 'number', ...numFrom('pitch_env.r_ms', { min: 5, max: 12000, default: 100 }) },
          amount_semis: { type: 'number', ...numFrom('pitch_env.amount_semis', { min: -48, max: 48, default: 0 }) },
          dest: { type: 'string', enum: [...PITCH_ENV_DEST_NAMES], default: PITCH_ENV_DEST_NAMES[0] },
        },
      },
      transpose: { type: 'number', ...numFrom('tune.semis', { min: -24, max: 24, default: 0 }), description: 'Whole-patch transpose in semitones.' },
      tune_cents: { type: 'number', ...numFrom('tune.cents', { min: -100, max: 100, default: 0 }), description: 'Whole-patch fine tune in cents.' },
      tune_blend: { type: 'number', ...numFrom('tune.blend', { min: 0, max: 1, default: 1 }), description: 'How much of the tuned signal is blended in.' },
      bend_range: { type: 'number', ...numFrom('voicing.bend_range', { min: 0, max: 24, default: 2 }), description: 'Pitch-bend range in semitones.' },
      granular: {
        type: 'object',
        description: 'The granular block. Free-form here: its fields are carried through untouched. When enabled is true the patch is stamped with the granular schema version.',
        properties: { enabled: { type: 'boolean', default: false } },
      },
      amp_env: envSchema('amp_env', { a: 5, d: 200, s: 0.8, r: 300 }),
      filter_env: envSchema('filter_env', { a: 2, d: 300, s: 0.3, r: 300 }),
      lfos: {
        type: 'array',
        description: `Always exactly ${LFO_COUNT} LFOs once resolved by the engine; fewer may be supplied and default in.`,
        minItems: 0,
        maxItems: LFO_COUNT,
        items: lfoSchema,
      },
      glide_ms: { type: 'number', ...numFrom('glide_ms', { min: 0, max: 3000, default: 0 }) },
      mono: { type: 'boolean', default: false },
      velocity_to: {
        type: 'object',
        additionalProperties: false,
        properties: {
          amp: { type: 'number', ...numFrom('velocity_to.amp', { min: 0, max: 1, default: 0.5 }) },
          cutoff: { type: 'number', ...numFrom('velocity_to.cutoff', { min: 0, max: 1, default: 0 }) },
        },
      },
      fx: {
        type: 'object',
        additionalProperties: false,
        properties: {
          chorus: {
            type: 'object',
            additionalProperties: false,
            properties: {
              on: { type: 'boolean', default: false },
              rate_hz: { type: 'number', ...numFrom('fx.chorus.rate_hz', { min: 0.05, max: 8, default: 0.8 }) },
              depth_ms: { type: 'number', ...numFrom('fx.chorus.depth_ms', { min: 0.2, max: 12, default: 3 }) },
              mix: { type: 'number', ...numFrom('fx.chorus.mix', { min: 0, max: 1, default: 0.4 }) },
            },
          },
          delay: {
            type: 'object',
            additionalProperties: false,
            properties: {
              on: { type: 'boolean', default: false },
              time_ms: { type: 'number', ...numFrom('fx.delay.time_ms', { min: 10, max: 2000, default: 380 }) },
              feedback: { type: 'number', ...numFrom('fx.delay.feedback', { min: 0, max: 0.95, default: 0.35 }) },
              mix: { type: 'number', ...numFrom('fx.delay.mix', { min: 0, max: 1, default: 0.2 }) },
              sync: { type: 'string', enum: [...LFO_SYNC_NAMES], default: '', description: 'Note value that locks the delay to the host tempo; "" uses time_ms.' },
            },
          },
        },
      },
      ir: {
        type: 'object',
        description:
          'Granular IR blend, convolved after the filter and before chorus/delay. ' +
          'NB: SynthParams.h\'s registry id for pre_gain_db is "ir.pre_gain" (name mismatch, preserved as-is).',
        additionalProperties: false,
        properties: {
          name: { type: 'string', default: '' },
          source: { type: 'string', enum: [...IR_SOURCES], description: 'library id | file path | url' },
          ref: { type: 'string', default: '', description: 'id, path or url, per `source`' },
          mix: { type: 'number', ...numFrom('ir.mix', { min: 0, max: 1, default: 0 }) },
          blend: { type: 'number', ...numFrom('ir.blend', { min: 0, max: 1, default: 1 }) },
          pre_gain_db: { type: 'number', ...numFrom('ir.pre_gain', { min: -24, max: 24, default: 0 }) },
        },
      },
      mix: {
        type: 'object',
        additionalProperties: false,
        description: "The synth's own trim, pan and ceiling; the row's fader sits on top.",
        properties: {
          gain_db: { type: 'number', ...numFrom('mix.gain_db', { min: -36, max: 12, default: 0 }) },
          pan: { type: 'number', ...numFrom('mix.pan', { min: -1, max: 1, default: 0 }) },
          limit_db: { type: 'number', ...numFrom('mix.limit_db', { min: -24, max: 0, default: 0 }) },
          width: { type: 'number', ...numFrom('mix.width', { min: 0, max: 2, default: 1 }) },
          width_mode: { type: 'string', enum: [...WIDTH_MODE_NAMES], default: WIDTH_MODE_NAMES[0] },
        },
      },
      analogue: {
        type: 'object',
        additionalProperties: false,
        description:
          'A fixed vintage pre-amp colour stage on the voice sum, after the filter and before the post processing modules.',
        properties: {
          voice: { type: 'integer', minimum: 0, maximum: 19, default: 4, description: 'Which of the 20 voices, 0-19 (see ANALOGUE_VOICE_NAMES). The registry id analogue.voice is the 1-20 UI value; this JSON field is one lower.' },
          amount: { type: 'number', ...numFrom('analogue.amount', { min: 0, max: 100, default: 0 }), description: 'Additive; 0 = bypassed.' },
        },
      },
      modules: modulesSchema,
      post: {
        type: 'object',
        additionalProperties: false,
        properties: {
          on: { type: 'boolean', default: false, description: 'The POST PROCESSING row is open.' },
          blend: { type: 'number', ...numFrom('fx.blend', { min: 0, max: 1, default: 1 }), description: 'Wet/dry blend of the whole post chain.' },
        },
      },
      links: { type: 'array', items: linkSchema, maxItems: 24 },
      controls: {
        type: 'array',
        description: 'Exactly 6 character controls from the designer. Each on-flag control maps onto one or more CONTROL_TARGETS.',
        items: controlSchema,
      },
      slots: {
        type: 'array',
        description: 'User/agent-pinned real dials: registry params promoted onto the row.',
        items: slotSchema,
      },
      values: {
        type: 'object',
        description: 'Current 0..1-normalised-or-native value per controls[].id, keyed by id.',
        additionalProperties: { type: ['number', 'boolean', 'string'] },
      },
    },
  };
}
