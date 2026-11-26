import { fileURLToPath } from 'node:url';
import path from 'node:path';
import os from 'node:os';

// Every lib module compiles to dist/lib/<name>.js, and every test module compiles to
// dist/test/<name>.test.js -- both exactly two directories below the repo root, so this
// one calculation is reusable everywhere.
function repoRootFrom(moduleUrl: string): string {
  return path.resolve(path.dirname(fileURLToPath(moduleUrl)), '..', '..');
}

export const REPO_ROOT = repoRootFrom(import.meta.url);

export const PARAMS_JSON_PATH = path.join(REPO_ROOT, 'data', 'params.generated.json');
export const KNOWLEDGE_JSON_PATH = path.join(REPO_ROOT, 'data', 'synths.json');
export const CHARTS_JSON_PATH = path.join(REPO_ROOT, 'data', 'charts.json');
export const ALBUMS_JSON_PATH = path.join(REPO_ROOT, 'data', 'albums.json');
export const MARKETS_JSON_PATH = path.join(REPO_ROOT, 'data', 'markets.json');
export const ARTISTS_JSON_PATH = path.join(REPO_ROOT, 'data', 'artists.json');
export const GENRES_JSON_PATH = path.join(REPO_ROOT, 'data', 'genres.json');
export const GLOSSARY_JSON_PATH = path.join(REPO_ROOT, 'data', 'glossary.json');
export const DX7_JSON_PATH = path.join(REPO_ROOT, 'data', 'dx7.json');
export const SERVER_CARD_PATH = path.join(REPO_ROOT, 'resources', 'server-card.json');

/** Where BoSynTest is expected to live if it has been built locally. Overridable so a
 *  deployed (Linux) instance, which will never have this binary, doesn't need it. */
export function bosynBinaryPath(): string {
  return (
    process.env.BOSYN_BINARY ??
    path.join(REPO_ROOT, '..', 'inst-box-of-synths', 'build', 'BoSynTest_artefacts', 'Release', 'BoSynTest')
  );
}

/** The user's local preset library. Overridable for tests so they never touch a real
 *  ~/Music folder. */
export function presetLibraryDir(): string {
  return (
    process.env.BOSYN_PRESET_DIR ?? path.join(os.homedir(), 'Music', 'Box of Rules', 'Synths')
  );
}
