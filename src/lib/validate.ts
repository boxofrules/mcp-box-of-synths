// Strict validation against the recipe contract (Source/SynthRecipe.h's documented
// JSON shape + the numeric bounds Source/SynthParams.h's registry uses for the same
// fields). Unlike recipe.ts's parsePatch (which mirrors Patch::fromVar's lenient
// silent-default behaviour), this REJECTS malformed input with descriptive errors --
// the two are deliberately different tools for different jobs.
import { findParam } from './params.js';
import {
  CONTROL_TARGETS,
  FILTER2_ROUTING_NAMES,
  FILTER2_TYPE_NAMES,
  FILTER_TYPE_NAMES,
  LFO_COUNT,
  LFO_SYNC_NAMES,
  PITCH_ENV_DEST_NAMES,
  VOWEL_NAMES,
  WIDTH_MODE_NAMES,
  FX_REFS,
  IR_SOURCES,
  LFO_DEST_NAMES,
  LFO_SHAPE_NAMES,
  LINK_SOURCES,
  LINK_TARGETS,
  SLOT_KINDS,
  SUB_WAVE_NAMES,
  WAVE_NAMES,
} from './recipe.js';

export interface ValidationResult {
  valid: boolean;
  /** What makes a patch invalid: a wrong shape, a wrong type, or a word that is not in a closed list. */
  errors: string[];
  /** Numbers outside the range the app's dials show. They do not make a patch invalid: the app
   *  itself saves such values (an imported sound, a modulated dial) and bounds them when it plays.
   *  clamp_patch pulls them in. */
  warnings: string[];
}

/** A macro map's target: one of the engine's own macro words, a modulation target, or any registry
 *  parameter id (the app writes all three). */
function isControlTarget(t: string): boolean {
  return CONTROL_TARGETS.includes(t) || LINK_TARGETS.includes(t) || findParam(t) !== undefined;
}

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export function validatePatch(input: unknown): ValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const push = (msg: string) => errors.push(msg);

  if (!isObj(input)) {
    return { valid: false, errors: ['patch must be a JSON object'], warnings };
  }
  const v = input;

  const checkString = (path: string, val: unknown) => {
    if (val !== undefined && typeof val !== 'string') push(`${path}: must be a string`);
  };
  const checkBool = (path: string, val: unknown) => {
    if (val !== undefined && typeof val !== 'boolean') push(`${path}: must be a boolean`);
  };
  const checkEnum = (path: string, val: unknown, allowed: readonly string[]) => {
    if (val === undefined) return;
    if (typeof val !== 'string' || !allowed.includes(val)) {
      push(`${path}: must be one of ${allowed.join('|')}, got ${JSON.stringify(val)}`);
    }
  };
  /** Range-checks a numeric field, preferring the live registry's bounds for
   *  `registryId` (so this never drifts from params.generated.json) and falling back
   *  to the literal given here if that id somehow isn't registered. */
  const checkRange = (path: string, val: unknown, registryId: string, fallback: { min: number; max: number }) => {
    if (val === undefined) return;
    if (typeof val !== 'number' || !Number.isFinite(val)) {
      push(`${path}: must be a number`);
      return;
    }
    const r = findParam(registryId) ?? fallback;
    if (val < r.min || val > r.max) warnings.push(`${path}: ${val} is outside [${r.min}, ${r.max}]`);
  };

  checkString('name', v.name);
  checkString('family', v.family); // a label: the app accepts any word ("init", "drum" ...)

  if (v.oscs !== undefined) {
    if (!Array.isArray(v.oscs)) push('oscs: must be an array');
    else {
      if (v.oscs.length < 1 || v.oscs.length > 3) push(`oscs: length must be 1-3, got ${v.oscs.length}`);
      v.oscs.forEach((o, i) => {
        const p = `oscs[${i}]`;
        if (!isObj(o)) {
          push(`${p}: must be an object`);
          return;
        }
        checkEnum(`${p}.wave`, o.wave, WAVE_NAMES);
        checkRange(`${p}.octave`, o.octave, 'osc1.octave', { min: -3, max: 3 });
        checkRange(`${p}.detune_cents`, o.detune_cents, 'osc1.detune_cents', { min: -50, max: 50 });
        checkRange(`${p}.pw`, o.pw, 'osc1.pw', { min: 0.05, max: 0.95 });
        checkRange(`${p}.level`, o.level, 'osc1.level', { min: 0, max: 1 });
        checkRange(`${p}.unison`, o.unison, 'osc1.unison', { min: 1, max: 7 });
        checkRange(`${p}.unison_detune_cents`, o.unison_detune_cents, 'osc1.unison_detune_cents', { min: 0, max: 60 });
        checkRange(`${p}.ratio`, o.ratio, 'osc1.ratio', { min: 0.25, max: 16 });
        checkRange(`${p}.fm_from`, o.fm_from, 'osc1.fm_from', { min: 0, max: 3 });
        checkRange(`${p}.fm_index`, o.fm_index, 'osc1.fm_index', { min: 0, max: 12 });
        checkRange(`${p}.fm_env`, o.fm_env, 'osc1.fm_env', { min: 0, max: 1 });
        checkRange(`${p}.feedback`, o.feedback, 'osc1.feedback', { min: 0, max: 1 });
        checkBool(`${p}.sync`, o.sync); checkBool(`${p}.ring`, o.ring); checkBool(`${p}.invert`, o.invert);
        checkRange(`${p}.morph`, o.morph, 'osc1.morph', { min: 0, max: 1 });
        checkEnum(`${p}.morph_to`, o.morph_to, WAVE_NAMES.slice(0, 5));
        if (o.harmonics !== undefined) {
          if (!Array.isArray(o.harmonics) || o.harmonics.length > 16) push(`${p}.harmonics: must be an array of up to 16 levels`);
          else o.harmonics.forEach((h, k) => { if (typeof h !== 'number' || h < 0 || h > 1) push(`${p}.harmonics[${k}]: must be 0-1`); });
        }
      });
    }
  }

  if (v.sub !== undefined) {
    if (!isObj(v.sub)) push('sub: must be an object');
    else {
      checkEnum('sub.wave', v.sub.wave, SUB_WAVE_NAMES);
      checkRange('sub.octave', v.sub.octave, 'sub.octave', { min: -2, max: 0 });
      checkRange('sub.level', v.sub.level, 'sub.level', { min: 0, max: 1 });
    }
  }
  checkRange('noise', v.noise, 'noise', { min: 0, max: 1 });

  if (v.filter !== undefined) {
    if (!isObj(v.filter)) push('filter: must be an object');
    else {
      checkEnum('filter.type', v.filter.type, FILTER_TYPE_NAMES);
      checkRange('filter.cutoff_hz', v.filter.cutoff_hz, 'filter.cutoff_hz', { min: 30, max: 18000 });
      checkRange('filter.res', v.filter.res, 'filter.res', { min: 0, max: 0.98 });
      checkRange('filter.env_amount', v.filter.env_amount, 'filter.env_amount', { min: -1, max: 1 });
      checkRange('filter.key_track', v.filter.key_track, 'filter.key_track', { min: 0, max: 1 });
      checkRange('filter.drive', v.filter.drive, 'filter.drive', { min: 0, max: 1 });
      checkBool('filter.on', v.filter.on);
    }
  }
  // the second filter, the pitch envelope and tuning (schema 3): present only when they do something
  if (v.filter2 !== undefined) {
    if (!isObj(v.filter2)) push('filter2: must be an object');
    else {
      checkBool('filter2.on', v.filter2.on);
      checkEnum('filter2.type', v.filter2.type, FILTER2_TYPE_NAMES);
      checkRange('filter2.cutoff_hz', v.filter2.cutoff_hz, 'filter2.cutoff_hz', { min: 30, max: 18000 });
      checkRange('filter2.res', v.filter2.res, 'filter2.res', { min: 0, max: 0.98 });
      checkRange('filter2.key_track', v.filter2.key_track, 'filter2.key_track', { min: 0, max: 1 });
      checkEnum('filter2.routing', v.filter2.routing, FILTER2_ROUTING_NAMES);
    }
  }
  if (v.pitch_env !== undefined) {
    if (!isObj(v.pitch_env)) push('pitch_env: must be an object');
    else {
      for (const k of ['a_ms', 'd_ms', 's', 'r_ms', 'amount_semis']) checkRange(`pitch_env.${k}`, v.pitch_env[k], `pitch_env.${k}`, { min: -48, max: 12000 });
      checkEnum('pitch_env.dest', v.pitch_env.dest, PITCH_ENV_DEST_NAMES);
    }
  }
  checkRange('transpose', v.transpose, 'tune.semis', { min: -24, max: 24 });
  checkRange('tune_cents', v.tune_cents, 'tune.cents', { min: -100, max: 100 });
  checkRange('tune_blend', v.tune_blend, 'tune.blend', { min: 0, max: 1 });
  checkRange('bend_range', v.bend_range, 'voicing.bend_range', { min: 0, max: 24 });
  if (v.granular !== undefined && !isObj(v.granular)) push('granular: must be an object');

  const checkEnv = (path: string, val: unknown, prefix: 'amp_env' | 'filter_env') => {
    if (val === undefined) return;
    if (!isObj(val)) {
      push(`${path}: must be an object`);
      return;
    }
    checkRange(`${path}.a_ms`, val.a_ms, `${prefix}.a_ms`, { min: 0.5, max: 8000 });
    checkRange(`${path}.d_ms`, val.d_ms, `${prefix}.d_ms`, { min: 5, max: 12000 });
    checkRange(`${path}.s`, val.s, `${prefix}.s`, { min: 0, max: 1 });
    checkRange(`${path}.r_ms`, val.r_ms, `${prefix}.r_ms`, { min: 5, max: 12000 });
  };
  checkEnv('amp_env', v.amp_env, 'amp_env');
  checkEnv('filter_env', v.filter_env, 'filter_env');

  if (v.lfos !== undefined) {
    if (!Array.isArray(v.lfos)) push('lfos: must be an array');
    else {
      if (v.lfos.length > LFO_COUNT) push(`lfos: at most ${LFO_COUNT}, got ${v.lfos.length}`);
      v.lfos.forEach((l, i) => {
        const p = `lfos[${i}]`;
        if (!isObj(l)) {
          push(`${p}: must be an object`);
          return;
        }
        checkEnum(`${p}.shape`, l.shape, LFO_SHAPE_NAMES);
        checkRange(`${p}.rate_hz`, l.rate_hz, 'lfo1.rate_hz', { min: 0.02, max: 40 });
        checkEnum(`${p}.dest`, l.dest, LFO_DEST_NAMES);
        checkRange(`${p}.amount`, l.amount, 'lfo1.amount', { min: 0, max: 1 });
        checkRange(`${p}.delay_ms`, l.delay_ms, 'lfo1.delay_ms', { min: 0, max: 5000 });
        checkEnum(`${p}.sync`, typeof l.sync === 'string' ? l.sync.toLowerCase() : l.sync, LFO_SYNC_NAMES);
        checkBool(`${p}.keytrack`, l.keytrack);
      });
    }
  }

  checkRange('glide_ms', v.glide_ms, 'glide_ms', { min: 0, max: 3000 });
  checkBool('mono', v.mono);

  if (v.velocity_to !== undefined) {
    if (!isObj(v.velocity_to)) push('velocity_to: must be an object');
    else {
      checkRange('velocity_to.amp', v.velocity_to.amp, 'velocity_to.amp', { min: 0, max: 1 });
      checkRange('velocity_to.cutoff', v.velocity_to.cutoff, 'velocity_to.cutoff', { min: 0, max: 1 });
    }
  }

  if (v.fx !== undefined) {
    if (!isObj(v.fx)) push('fx: must be an object');
    else {
      if (v.fx.chorus !== undefined) {
        if (!isObj(v.fx.chorus)) push('fx.chorus: must be an object');
        else {
          checkBool('fx.chorus.on', v.fx.chorus.on);
          checkRange('fx.chorus.rate_hz', v.fx.chorus.rate_hz, 'fx.chorus.rate_hz', { min: 0.05, max: 8 });
          checkRange('fx.chorus.depth_ms', v.fx.chorus.depth_ms, 'fx.chorus.depth_ms', { min: 0.2, max: 12 });
          checkRange('fx.chorus.mix', v.fx.chorus.mix, 'fx.chorus.mix', { min: 0, max: 1 });
        }
      }
      if (v.fx.delay !== undefined) {
        if (!isObj(v.fx.delay)) push('fx.delay: must be an object');
        else {
          checkBool('fx.delay.on', v.fx.delay.on);
          checkRange('fx.delay.time_ms', v.fx.delay.time_ms, 'fx.delay.time_ms', { min: 10, max: 2000 });
          checkRange('fx.delay.feedback', v.fx.delay.feedback, 'fx.delay.feedback', { min: 0, max: 0.95 });
          checkRange('fx.delay.mix', v.fx.delay.mix, 'fx.delay.mix', { min: 0, max: 1 });
        }
      }
    }
  }

  if (v.ir !== undefined) {
    if (!isObj(v.ir)) push('ir: must be an object');
    else {
      checkString('ir.name', v.ir.name);
      // "" is ir.source's own default/no-IR-configured state (SynthRecipe.h defaults
      // irSource to an empty string and never enum-validates it -- "library|file|url"
      // is documentation of the intended values, not an engine-enforced constraint).
      // Only a *non-empty* value gets held to that enum.
      if (v.ir.source !== undefined && v.ir.source !== '') checkEnum('ir.source', v.ir.source, IR_SOURCES);
      checkString('ir.ref', v.ir.ref);
      checkRange('ir.mix', v.ir.mix, 'ir.mix', { min: 0, max: 1 });
      checkRange('ir.blend', v.ir.blend, 'ir.blend', { min: 0, max: 1 });
      checkRange('ir.pre_gain_db', v.ir.pre_gain_db, 'ir.pre_gain', { min: -24, max: 24 });
    }
  }

  if (v.controls !== undefined) {
    if (!Array.isArray(v.controls)) push('controls: must be an array');
    else {
      v.controls.forEach((c, i) => {
        const p = `controls[${i}]`;
        if (!isObj(c)) {
          push(`${p}: must be an object`);
          return;
        }
        if (typeof c.id !== 'string' || c.id.length === 0) push(`${p}.id: required, non-empty string`);
        checkString(`${p}.label`, c.label);
        checkString(`${p}.unit`, c.unit);
        if (c.min !== undefined && typeof c.min !== 'number') push(`${p}.min: must be a number`);
        if (c.max !== undefined && typeof c.max !== 'number') push(`${p}.max: must be a number`);
        if (c.default !== undefined && typeof c.default !== 'number') push(`${p}.default: must be a number`);
        checkBool(`${p}.on`, c.on);
        if (c.maps !== undefined) {
          if (!Array.isArray(c.maps)) push(`${p}.maps: must be an array`);
          else {
            c.maps.forEach((m, j) => {
              const mp = `${p}.maps[${j}]`;
              if (!isObj(m)) {
                push(`${mp}: must be an object`);
                return;
              }
              if (typeof m.target !== 'string' || !isControlTarget(m.target)) push(`${mp}.target: ${JSON.stringify(m.target)} is not something a macro can move (see get_capabilities: control_targets, link_targets, or a parameter id)`);
              checkBool(`${mp}.off`, m.off);
              if (m.scale !== undefined && typeof m.scale !== 'number') push(`${mp}.scale: must be a number`);
            });
          }
        }
      });
    }
  }

  if (v.slots !== undefined) {
    if (!Array.isArray(v.slots)) push('slots: must be an array');
    else {
      v.slots.forEach((s, i) => {
        const p = `slots[${i}]`;
        if (!isObj(s)) {
          push(`${p}: must be an object`);
          return;
        }
        const kind = typeof s.kind === 'string' ? s.kind : 'param';
        if (!SLOT_KINDS.includes(kind as (typeof SLOT_KINDS)[number])) push(`${p}.kind: must be one of ${SLOT_KINDS.join('|')}, got ${JSON.stringify(s.kind)}`);
        const ref = typeof s.ref === 'string' && s.ref.length > 0 ? s.ref : s.param;
        if (typeof ref !== 'string' || ref.length === 0) push(`${p}.param: required, non-empty string (or ref)`);
        else if (kind === 'param' && !findParam(ref)) push(`${p}.param: "${ref}" is not a known parameter id (see list_params)`);
        else if (kind === 'fx' && !FX_REFS.includes(ref) && !ref.startsWith('fx.file.')) push(`${p}.ref: "${ref}" is not a post processing tile (${FX_REFS.join('|')})`);
        else if (kind === 'macro' && Array.isArray(v.controls) && !v.controls.some((c) => isObj(c) && c.id === ref)) push(`${p}.ref: "${ref}" names no controls[].id`);
        checkString(`${p}.label`, s.label);
        if (s.locked !== undefined) checkBool(`${p}.locked`, s.locked);
        if (s.bypassed !== undefined) checkBool(`${p}.bypassed`, s.bypassed);
      });
    }
  }

  if (v.links !== undefined) {
    if (!Array.isArray(v.links)) push('links: must be an array');
    else v.links.forEach((l, i) => {
      const p = `links[${i}]`;
      if (!isObj(l)) { push(`${p}: must be an object`); return; }
      const src = l.source;
      if (typeof src !== 'string' || src.length === 0) push(`${p}.source: required`);
      else if (!LINK_SOURCES.includes(src) && !src.startsWith('macro:') && !src.startsWith('row:')) push(`${p}.source: "${src}" is not a source (${LINK_SOURCES.join('|')}, macro:<id>, row:<n>)`);
      checkEnum(`${p}.target`, l.target, LINK_TARGETS);
      if (l.depth !== undefined) checkRange(`${p}.depth`, l.depth, 'link.depth', { min: -1, max: 1 });
      if (l.on !== undefined) checkBool(`${p}.on`, l.on);
    });
  }
  if (v.mix !== undefined) {
    if (!isObj(v.mix)) push('mix: must be an object');
    else {
      checkRange('mix.gain_db', v.mix.gain_db, 'mix.gain_db', { min: -36, max: 12 });
      checkRange('mix.pan', v.mix.pan, 'mix.pan', { min: -1, max: 1 });
      checkRange('mix.limit_db', v.mix.limit_db, 'mix.limit_db', { min: -24, max: 0 });
      checkRange('mix.width', v.mix.width, 'mix.width', { min: 0, max: 2 });
      checkEnum('mix.width_mode', v.mix.width_mode, WIDTH_MODE_NAMES);
    }
  }
  if (v.analogue !== undefined) {
    if (!isObj(v.analogue)) push('analogue: must be an object');
    else {
      // Not the registry id: 'analogue.voice' there is the 1..20 UI value; the recipe JSON field is 0..19.
      checkRange('analogue.voice', v.analogue.voice, 'analogue.voice#recipe', { min: 0, max: 19 });
      checkRange('analogue.amount', v.analogue.amount, 'analogue.amount', { min: 0, max: 100 });
    }
  }
  if (v.post !== undefined) {
    if (!isObj(v.post)) push('post: must be an object');
    else { if (v.post.on !== undefined) checkBool('post.on', v.post.on); checkRange('post.blend', v.post.blend, 'fx.blend', { min: 0, max: 1 }); }
  }
  if (v.modules !== undefined) {
    if (!isObj(v.modules)) push('modules: must be an object');
    else {
      const m = v.modules;
      const block = (name: string, checks: (b: Record<string, unknown>) => void) => {
        if (m[name] === undefined) return;
        if (!isObj(m[name])) { push(`modules.${name}: must be an object`); return; }
        const b = m[name] as Record<string, unknown>;
        if (b.on !== undefined) checkBool(`modules.${name}.on`, b.on);
        checks(b);
      };
      block('br108', (b) => {
        checkRange('modules.br108.channel', b.channel, 'modules.br108.channel', { min: 0, max: 19 });
        checkRange('modules.br108.colour', b.colour, 'fx.br108.colour', { min: 0, max: 200 });
        checkRange('modules.br108.warmth', b.warmth, 'fx.br108.warmth', { min: 0, max: 100 });
        for (const k of ['lo_db', 'mid_db', 'hi_db']) checkRange(`modules.br108.${k}`, b[k], `modules.br108.${k}`, { min: -16, max: 16 });
        checkRange('modules.br108.mid_idx', b.mid_idx, 'modules.br108.mid_idx', { min: 0, max: 5 });
        checkRange('modules.br108.drive', b.drive, 'fx.br108.drive', { min: 0, max: 100 });
      });
      block('octave', (b) => { checkRange('modules.octave.dir', b.dir, 'modules.octave.dir', { min: 0, max: 1 }); checkRange('modules.octave.mix', b.mix, 'modules.octave.mix', { min: 0, max: 1 }); });
      block('formant', (b) => { for (const k of ['morph', 'amount', 'res', 'shift']) checkRange(`modules.formant.${k}`, b[k], `fx.formant.${k}`, { min: -12, max: 12 }); for (const k of ['vowel_a', 'vowel_b']) if (b[k] !== undefined && !isObj(b[k])) checkEnum(`modules.formant.${k}`, typeof b[k] === 'string' ? (b[k] as string).toLowerCase() : b[k], VOWEL_NAMES); });
      block('comp', (b) => { for (const k of ['amount', 'attack_ms', 'release_ms']) checkRange(`modules.comp.${k}`, b[k], `fx.comp.${k}`, { min: 0, max: 2000 }); });
      block('reverb', (b) => { for (const k of ['mix', 'size', 'damp']) checkRange(`modules.reverb.${k}`, b[k], `fx.reverb.${k}`, { min: 0, max: 1 }); });
      block('ott', (b) => { for (const k of ['depth', 'time']) checkRange(`modules.ott.${k}`, b[k], `fx.ott.${k}`, { min: 0, max: 1 }); });
      block('fold', (b) => { for (const k of ['amount', 'shape']) checkRange(`modules.fold.${k}`, b[k], `fx.fold.${k}`, { min: 0, max: 1 }); });
      block('fuzz', (b) => {
        checkRange('modules.fuzz.amount', b.amount, 'fx.fuzz.amount', { min: 0, max: 3 });
        checkRange('modules.fuzz.bite', b.bite, 'fx.fuzz.bite', { min: -1, max: 1 });
        checkRange('modules.fuzz.low', b.low, 'fx.fuzz.low', { min: -1, max: 1 });
        checkRange('modules.fuzz.body', b.body, 'fx.fuzz.body', { min: 0, max: 4 });
        checkRange('modules.fuzz.level_db', b.level_db, 'fx.fuzz.level_db', { min: -12, max: 12 });
      });
      block('crush', (b) => { checkRange('modules.crush.bits', b.bits, 'fx.crush.bits', { min: 2, max: 16 }); checkRange('modules.crush.rate', b.rate, 'fx.crush.rate', { min: 1, max: 40 }); });
      block('flange', (b) => { checkRange('modules.flange.amount', b.amount, 'fx.flange.amount', { min: 0, max: 1 }); checkRange('modules.flange.rate_hz', b.rate_hz, 'fx.flange.rate_hz', { min: 0.05, max: 5 }); });
      block('phaser', (b) => { checkRange('modules.phaser.amount', b.amount, 'fx.phaser.amount', { min: 0, max: 1 }); checkRange('modules.phaser.rate_hz', b.rate_hz, 'fx.phaser.rate_hz', { min: 0.05, max: 5 }); });
    }
  }

  // an object of control id -> value; a designer that set none may send null or an empty list
  if (v.values !== undefined && v.values !== null && !isObj(v.values) && !(Array.isArray(v.values) && v.values.length === 0)) push('values: must be an object');
  if (v.schema !== undefined && typeof v.schema !== 'number') push('schema: must be a number');

  return { valid: errors.length === 0, errors, warnings };
}
