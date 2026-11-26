import { fileURLToPath } from 'node:url';
import path from 'node:path';
import os from 'node:os';

// Every lib module compiles to dist/lib/<name>.js, and every test module compiles to
// dist/test/<name>.test.js -- both exactly two directories below the repo root, so this
// one calculation is reusable everywhere.
function repoRootFrom(moduleUrl: string): string {
  return path.resolve(path.dirname(fileURLToPath(moduleUrl)), '..', '..');
}

/** True in the self-contained program the Box Of Synths installers ship (one executable with
 *  its runtime inside, made by scripts/build-standalone.mjs). There is no dist/lib/ there:
 *  everything the server reads sits beside the executable, in data/. */
export const STANDALONE = process.env.BOSYN_MCP_STANDALONE === '1';

export const REPO_ROOT = STANDALONE ? path.dirname(process.execPath) : repoRootFrom(import.meta.url);

export const PARAMS_JSON_PATH = path.join(REPO_ROOT, 'data', 'params.generated.json');
/** The recipe's closed word lists, read from the app's source by scripts/extract-contract.mjs. */
export const CONTRACT_JSON_PATH = path.join(REPO_ROOT, 'data', 'contract.generated.json');
/** Where the knowledge base lives. It is proprietary and not in the public repository: the
 *  Box Of Synths installer ships it, and points the server at it with BOSYN_DATA_DIR. Without
 *  it the server still runs; the knowledge tools answer that the database is not installed. */
export const KB_DIR = process.env.BOSYN_DATA_DIR ?? path.join(REPO_ROOT, 'data');
export const KNOWLEDGE_JSON_PATH = path.join(KB_DIR, 'synths.json');
export const CHARTS_JSON_PATH = path.join(KB_DIR, 'charts.json');
export const ALBUMS_JSON_PATH = path.join(KB_DIR, 'albums.json');
export const MARKETS_JSON_PATH = path.join(KB_DIR, 'markets.json');
export const ARTISTS_JSON_PATH = path.join(KB_DIR, 'artists.json');
export const GENRES_JSON_PATH = path.join(KB_DIR, 'genres.json');
export const GLOSSARY_JSON_PATH = path.join(KB_DIR, 'glossary.json');
export const DX7_JSON_PATH = path.join(KB_DIR, 'dx7.json');
export const SERVER_CARD_PATH = path.join(REPO_ROOT, 'resources', 'server-card.json');

/** Where BoSynTest is expected to live if it has been built locally. Overridable so a
 *  deployed (Linux) instance, which will never have this binary, doesn't need it. */
export function bosynBinaryPath(): string {
  return (
    process.env.BOSYN_BINARY ??
    path.resolve(REPO_ROOT, '..', 'inst-box-of-synths', 'build', 'BoSynTest_artefacts', 'Release', 'BoSynTest')
  );
}

/** The user's local preset library. Overridable for tests so they never touch a real
 *  ~/Music folder. */
export function presetLibraryDir(): string {
  return (
    process.env.BOSYN_PRESET_DIR ?? path.join(os.homedir(), 'Music', 'Box of Rules', 'Synths')
  );
}
