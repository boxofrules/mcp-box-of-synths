// Reads/writes the user's local preset library, matching bos_synth::PresetStore
// (Source/PresetStore.h). Scoped deliberately to exactly what the task (and
// PresetStore::savePatch) covers: bare single-patch files directly under
// `~/Music/Box of Rules/Synths/*.json` -- NOT the `Racks/` subdirectory (multi-row
// racks are a different, richer format PresetStore also supports, out of scope here)
// and NOT dotfiles like the store's `.cloud-cache.json` (PresetStore's own *.json
// wildcard scan doesn't distinguish these; we do, deliberately, since the task's glob
// reads as a conventional non-hidden listing).
import { mkdirSync, readdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { presetLibraryDir } from './paths.js';

/** PresetStore::slugify: lowercase, retain [a-z0-9 _-], spaces -> dashes, "patch" if
 *  that leaves nothing. */
export function slugify(name: string): string {
  const kept = name
    .toLowerCase()
    .split('')
    .filter((ch) => /[a-z0-9 _-]/.test(ch))
    .join('')
    .split(' ')
    .join('-');
  return kept.length ? kept : 'patch';
}

export interface PresetSummary {
  slug: string;
  name: string;
  family?: string;
  file: string;
}

function listFiles(): string[] {
  const dir = presetLibraryDir();
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isFile() && d.name.endsWith('.json') && !d.name.startsWith('.'))
    .map((d) => d.name)
    .sort();
}

export function listPresets(): PresetSummary[] {
  const dir = presetLibraryDir();
  const out: PresetSummary[] = [];
  for (const fname of listFiles()) {
    const full = path.join(dir, fname);
    const slug = fname.slice(0, -'.json'.length);
    try {
      const parsed = JSON.parse(readFileSync(full, 'utf8'));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        out.push({
          slug,
          name: typeof parsed.name === 'string' && parsed.name ? parsed.name : slug,
          family: typeof parsed.family === 'string' ? parsed.family : undefined,
          file: full,
        });
      }
    } catch {
      // not valid JSON -- skip rather than fail the whole listing
    }
  }
  return out;
}

export interface GetPresetResult {
  found: boolean;
  slug?: string;
  file?: string;
  patch?: unknown;
  available?: PresetSummary[];
}

/** Looks a preset up by slug first (exact `<slugify(query)>.json>` file), then by
 *  case-insensitive match against stored preset names or existing slugs. */
export function getPreset(nameOrSlug: string): GetPresetResult {
  const dir = presetLibraryDir();
  const bySlug = slugify(nameOrSlug);
  const direct = path.join(dir, `${bySlug}.json`);
  if (existsSync(direct)) {
    try {
      const patch = JSON.parse(readFileSync(direct, 'utf8'));
      return { found: true, slug: bySlug, file: direct, patch };
    } catch {
      // fall through to listing-based lookup / not-found
    }
  }
  const all = listPresets();
  const q = nameOrSlug.trim().toLowerCase();
  const match = all.find((p) => p.slug.toLowerCase() === q || p.name.toLowerCase() === q);
  if (match) {
    try {
      const patch = JSON.parse(readFileSync(match.file, 'utf8'));
      return { found: true, slug: match.slug, file: match.file, patch };
    } catch {
      // fall through
    }
  }
  return { found: false, available: all };
}

export interface SavePresetResult {
  saved: boolean;
  file?: string;
  slug?: string;
  reason?: string;
}

/** Writes `patch` (with its "name" forced to `name`, matching PresetStore::savePatch's
 *  `q.name = name;`) to `<slugify(name)>.json` in the library. Refuses to clobber an
 *  existing file unless `overwrite` is true. */
export function savePreset(patch: unknown, name: string, overwrite = false): SavePresetResult {
  const dir = presetLibraryDir();
  mkdirSync(dir, { recursive: true });
  const slug = slugify(name);
  const file = path.join(dir, `${slug}.json`);
  if (existsSync(file) && !overwrite) {
    return { saved: false, slug, file, reason: `"${slug}.json" already exists. Pass overwrite: true to replace it.` };
  }
  const body = patch && typeof patch === 'object' && !Array.isArray(patch) ? { ...(patch as object) } : {};
  (body as Record<string, unknown>).name = name;
  writeFileSync(file, JSON.stringify(body, null, 2) + '\n');
  return { saved: true, slug, file };
}
