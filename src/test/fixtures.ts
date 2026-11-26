// Shared test fixtures. Kept separate from src/lib so it's obviously test-only.
import path from 'node:path';
import { REPO_ROOT } from '../lib/paths.js';

/** The real BoSynTest binary's default path (same default as paths.ts's
 *  bosynBinaryPath() when BOSYN_BINARY is unset) -- a hardcoded literal here, not
 *  derived from the live env-dependent function, so tests that check "is the real
 *  binary built" behave the same regardless of what other tests do to process.env.
 *  Tests against it are skipped (not failed) when it isn't present -- it's a local
 *  macOS build artifact, never guaranteed in CI or on a deploy host. */
export const REAL_BINARY_PATH_FOR_TESTS =
  path.join(REPO_ROOT, '..', 'inst-box-of-synths', 'build', 'BoSynTest_artefacts', 'Release', 'BoSynTest');
