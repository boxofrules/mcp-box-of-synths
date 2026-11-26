#!/usr/bin/env node
// Runs on `prepublishOnly`. `package.json` is `"private": true`, so npm already refuses to
// publish this package -- this is the second lock, for the day someone flips that flag to
// cut a public client and does not realise `files` still carries the whole knowledge base.
//
// See data/NOTICE.md. To publish something from this repository deliberately, cut a package
// that does not contain data/ rather than setting the override.
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

const shipsData =
  !Array.isArray(pkg.files) || pkg.files.some((f) => f === 'data' || f.startsWith('data/'));

if (shipsData && existsSync(path.join(ROOT, 'data'))) {
  console.error(
    [
      '',
      'REFUSING TO PUBLISH: this package would ship data/, the Box Of Synths knowledge base.',
      '',
      'That corpus is proprietary and is the moat around a pending patent application.',
      'See data/NOTICE.md.',
      '',
      'If you meant to publish a public thin client, build a package that excludes data/ and',
      'the contract modules, rather than overriding this check.',
      '',
    ].join('\n'),
  );
  process.exit(1);
}
