// clamp_patch's implementation: the lenient path, with a receipt.
//
// The contract has two doors. validate_patch is the strict one -- it rejects and explains,
// and never alters anything. canonicalize() (recipe.ts) is the forgiving one the plugin
// itself uses: it takes anything patch-shaped, coerces types, fills defaults and carries every
// key it does not model through untouched (schema 3), and always yields something
// loadable. The forgiving door is the more useful one for an agent iterating on a patch,
// but on its own it is silent: you get a valid patch back with no indication that your
// 40 kHz cutoff quietly became 18 kHz.
//
// So this module canonicalises, then diffs the caller's input against the result and
// reports every value that was changed or dropped (a carried-through key is neither). Only fields the caller actually supplied
// are compared -- defaults filled in for absent fields are not "changes" and would drown
// the useful signal.
//
// One thing canonicalize does NOT do, despite the name of this tool: force numbers into
// range. It is a line-by-line port of the plugin's `fromVar`, which trusts the incoming
// value (a 40 kHz cutoff survives it intact) and leaves range enforcement to the parameter
// layer downstream. So there is a second pass here, over the parameter registry -- the same
// registry, and the same clamping `resolveValue`, that set_param goes through. That covers
// every addressable parameter. Structural fields the registry does not address (control
// maps, links, the harmonics arrays) are canonicalised but not range-clamped, which is why
// this tool does not claim its output always satisfies validate_patch. It claims to be the
// patch the plugin would load, with the changes named.
import { canonicalize, parsePatch, serializePatch } from './recipe.js';
import { allParams, resolveValue } from './params.js';
import { validatePatch } from './validate.js';

export type ChangeAction = 'clamped' | 'dropped';

export interface Change {
  path: string;
  action: ChangeAction;
  from: unknown;
  to?: unknown;
}

/** Reported-change ceiling. A caller who sends something wildly off-contract gets the
 *  first 200 problems, which is already far more than anyone acts on, plus a truncation
 *  note -- rather than a megabyte of diff. */
const MAX_CHANGES = 200;

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Numbers only ever move here by clamping or rounding, both of which are far larger than
 *  float noise, so an epsilon costs nothing and stops arithmetic artefacts being reported
 *  as if the caller had done something wrong. */
function sameValue(a: unknown, b: unknown): boolean {
  if (typeof a === 'number' && typeof b === 'number') {
    if (Number.isNaN(a) && Number.isNaN(b)) return true;
    return Math.abs(a - b) <= 1e-9;
  }
  return a === b;
}

function walk(input: unknown, canon: unknown, path: string, out: Change[]): void {
  if (out.length >= MAX_CHANGES) return;

  if (isPlainObject(input)) {
    if (!isPlainObject(canon)) {
      out.push({ path, action: 'dropped', from: input });
      return;
    }
    for (const key of Object.keys(input)) {
      const child = path ? `${path}.${key}` : key;
      if (!(key in canon)) {
        out.push({ path: child, action: 'dropped', from: input[key] });
        if (out.length >= MAX_CHANGES) return;
        continue;
      }
      walk(input[key], canon[key], child, out);
      if (out.length >= MAX_CHANGES) return;
    }
    return;
  }

  if (Array.isArray(input)) {
    if (!Array.isArray(canon)) {
      out.push({ path, action: 'dropped', from: input });
      return;
    }
    for (let i = 0; i < input.length; i++) {
      const child = `${path}[${i}]`;
      if (i >= canon.length) {
        // e.g. a 4th oscillator: parsed, then cut to the contract's limit
        out.push({ path: child, action: 'dropped', from: input[i] });
        if (out.length >= MAX_CHANGES) return;
        continue;
      }
      walk(input[i], canon[i], child, out);
      if (out.length >= MAX_CHANGES) return;
    }
    return;
  }

  // leaf
  if (canon === undefined) {
    out.push({ path, action: 'dropped', from: input });
    return;
  }
  if (!sameValue(input, canon)) {
    out.push({ path, action: 'clamped', from: input, to: canon });
  }
}

export interface ClampResult {
  ok: true;
  patch: Record<string, unknown>;
  changed: boolean;
  changes: Change[];
  /** What clamping could NOT fix. Ranges are repairable; a closed vocabulary is not --
   *  `family: "x"` is not a typo this tool is entitled to guess its way out of, so it
   *  survives canonicalisation and is reported here instead of being silently replaced
   *  with a family the caller never asked for. Absent when the result validates clean. */
  remaining_errors?: string[];
  /** The validator's warnings on the clamped patch (numbers outside a registry range that the
   *  registry pass could not reach, which do not make a patch invalid). Absent when there are none. */
  remaining_warnings?: string[];
  truncated?: boolean;
  note?: string;
}

/** The registry pass: read every addressable parameter back out of the parsed patch, push
 *  it through the registry's own clamping coercion, and write it back if it moved. */
function clampThroughRegistry(canonical: Record<string, unknown>): Record<string, unknown> {
  const internal = parsePatch(canonical);
  let moved = false;
  for (const def of allParams()) {
    let current: number;
    try {
      current = def.get(internal);
    } catch {
      continue; // a parameter that cannot be read is not one we can clamp
    }
    let fixed: number;
    try {
      fixed = resolveValue(def, current);
    } catch {
      continue; // non-finite: resolveValue refuses it, and inventing a value would be worse
    }
    if (fixed !== current) {
      def.set(internal, fixed);
      moved = true;
    }
  }
  return moved ? serializePatch(internal) : canonical;
}

export function clampPatch(input: unknown): ClampResult {
  const patch = clampThroughRegistry(canonicalize(input));
  const changes: Change[] = [];
  // Only walk when the caller gave us an object; a non-object input is wholly replaced by
  // the default patch, and reporting that as one giant "dropped" is less useful than saying so.
  if (isPlainObject(input)) {
    walk(input, patch, '', changes);
  }

  const truncated = changes.length >= MAX_CHANGES;
  const verdict = validatePatch(patch);
  return {
    ok: true,
    patch,
    changed: changes.length > 0 || !isPlainObject(input),
    changes,
    ...(verdict.valid ? {} : { remaining_errors: verdict.errors }),
    ...(verdict.warnings.length > 0 ? { remaining_warnings: verdict.warnings } : {}),
    ...(truncated ? { truncated: true } : {}),
    ...(isPlainObject(input)
      ? {}
      : { note: 'Input was not an object, so the canonical default patch was returned unchanged from defaults.' }),
  };
}
