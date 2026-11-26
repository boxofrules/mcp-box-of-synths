#!/usr/bin/env node
// Builds the self-contained Box Of Synths MCP program the installers ship: ONE executable per
// platform with its runtime inside (Node's single executable application), plus the data
// folder it reads. Nothing has to be installed on the user's machine.
//
//   node scripts/build-standalone.mjs --knowledge <inst-box-of-synths>/knowledge [--out out/standalone]
//                                     [--targets macos,windows,linux] [--node 24.11.1]
//
// Output, one folder per platform, ready for the installer to copy as it is:
//   <out>/macos/box-of-synths-mcp          universal (arm64 + x86_64), NOT signed: the pkg script signs it
//   <out>/windows/box-of-synths-mcp.exe    x64, NOT signed: the release script on the build PC signs it
//   <out>/linux/box-of-synths-mcp          x86_64
//   each with data/ (the knowledge base at that commit + params.generated.json) and
//   "Connect an agent.txt".
//
// The Node runtimes come from nodejs.org and are checked against that release's SHASUMS256.txt
// before use; they are cached in ~/.cache/box-of-synths-mcp/node.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync, chmodSync, copyFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const arg = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : fallback; };
const NODE_VERSION = arg('node', process.versions.node);
const OUT = path.resolve(arg('out', path.join(ROOT, 'out', 'standalone')));
const KNOWLEDGE = arg('knowledge');
const TARGETS = arg('targets', 'macos,windows,linux').split(',');
const CACHE = path.join(os.homedir(), '.cache', 'box-of-synths-mcp', 'node', `v${NODE_VERSION}`);
const VERSION = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
const FUSE = 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2';
const KB_FILES = ['synths', 'charts', 'albums', 'markets', 'artists', 'genres', 'glossary', 'dx7'];

if (!KNOWLEDGE || !existsSync(path.join(KNOWLEDGE, 'synths.json'))) {
  console.error('Pass --knowledge <path to inst-box-of-synths/knowledge> (the release checkout, so the data matches the app).');
  process.exit(1);
}
const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { stdio: 'inherit', cwd: ROOT, ...opts });
const bin = (name) => path.join(ROOT, 'node_modules', '.bin', name);

// 1. one CommonJS file: the stdio entry and everything it imports
const work = path.join(OUT, '.work');
rmSync(OUT, { recursive: true, force: true });
mkdirSync(work, { recursive: true });
run(bin('tsc'), ['--noEmit']);
run(bin('esbuild'), [
  'src/stdio.ts', '--bundle', '--platform=node', '--format=cjs', '--target=node20', '--legal-comments=none',
  '--define:process.env.BOSYN_MCP_STANDALONE="1"',
  `--define:process.env.BOSYN_MCP_VERSION="${VERSION}"`,
  // nothing reads import.meta.url in the self-contained build, but the bundler must be given a value
  '--define:import.meta.url="file:///box-of-synths-mcp"',
  `--outfile=${path.join(work, 'bundle.cjs')}`,
]);

// 2. the blob Node injects into a copy of itself
writeFileSync(path.join(work, 'sea.json'), JSON.stringify({
  main: path.join(work, 'bundle.cjs'), output: path.join(work, 'sea.blob'),
  disableExperimentalSEAWarning: true, useSnapshot: false, useCodeCache: false,
}));
run(process.execPath, ['--experimental-sea-config', path.join(work, 'sea.json')]);

// 3. the runtimes, checked against the release's published checksums
mkdirSync(CACHE, { recursive: true });
const base = `https://nodejs.org/dist/v${NODE_VERSION}`;
const sumsFile = path.join(CACHE, 'SHASUMS256.txt');
if (!existsSync(sumsFile)) run('curl', ['-fsSL', '-o', sumsFile, `${base}/SHASUMS256.txt`]);
const sums = Object.fromEntries(readFileSync(sumsFile, 'utf8').trim().split('\n').map((l) => l.trim().split(/\s+/).reverse()));
function fetchChecked(name) {
  const file = path.join(CACHE, name.replaceAll('/', '_'));
  if (!existsSync(file)) run('curl', ['-fsSL', '-o', file, `${base}/${name}`]);
  const got = createHash('sha256').update(readFileSync(file)).digest('hex');
  if (!sums[name] || sums[name] !== got) { rmSync(file); throw new Error(`checksum mismatch for ${name}`); }
  return file;
}
function nodeFromTarball(platformArch) {   // -> path to the bare `node` binary
  const name = `node-v${NODE_VERSION}-${platformArch}`;
  const dest = path.join(CACHE, name, 'bin', 'node');
  if (!existsSync(dest)) run('tar', ['-xzf', fetchChecked(`${name}.tar.gz`), '-C', CACHE, `${name}/bin/node`]);
  return dest;
}
function inject(target, extra = []) {
  run(bin('postject'), [target, 'NODE_SEA_BLOB', path.join(work, 'sea.blob'), '--sentinel-fuse', FUSE, ...extra]);
}

/** Removes the Authenticode signature from a PE file: the certificate table sits at the end of the
 *  file and is named by data directory 4, so clear that entry and cut the file there. */
function stripAuthenticode(file) {
  const buf = readFileSync(file);
  const pe = buf.readUInt32LE(0x3c);
  if (buf.toString('latin1', pe, pe + 4) !== 'PE\0\0') throw new Error(`${file} is not a PE file`);
  const opt = pe + 24;
  const magic = buf.readUInt16LE(opt);
  if (magic !== 0x20b) throw new Error(`${file} is not a 64-bit PE file`);
  const dir = opt + 112 + 4 * 8;   // PE32+: the data directories start at 112; entry 4 is the certificate table
  const at = buf.readUInt32LE(dir), size = buf.readUInt32LE(dir + 4);
  if (at === 0 || size === 0) return;
  if (at + size !== buf.length) throw new Error(`${file}: the certificate table is not at the end of the file`);
  buf.writeUInt32LE(0, dir); buf.writeUInt32LE(0, dir + 4);
  buf.writeUInt32LE(0, opt + 64);   // the optional header checksum: zero is accepted for programs
  writeFileSync(file, buf.subarray(0, at));
}

// 4. the data folder and the note every platform carries
function stage(dir) {
  mkdirSync(path.join(dir, 'data'), { recursive: true });
  for (const f of KB_FILES) copyFileSync(path.join(KNOWLEDGE, `${f}.json`), path.join(dir, 'data', `${f}.json`));
  copyFileSync(path.join(ROOT, 'data', 'params.generated.json'), path.join(dir, 'data', 'params.generated.json'));
  copyFileSync(path.join(ROOT, 'data', 'contract.generated.json'), path.join(dir, 'data', 'contract.generated.json'));
  copyFileSync(path.join(ROOT, 'resources', 'connect-an-agent.txt'), path.join(dir, 'Connect an agent.txt'));
}

if (TARGETS.includes('macos')) {
  const dir = path.join(OUT, 'macos'); mkdirSync(dir, { recursive: true });
  const slices = [];
  for (const arch of ['arm64', 'x64']) {
    const slice = path.join(work, `node-darwin-${arch}`);
    copyFileSync(nodeFromTarball(`darwin-${arch}`), slice); chmodSync(slice, 0o755);
    run('codesign', ['--remove-signature', slice]);
    inject(slice, ['--macho-segment-name', 'NODE_SEA']);
    slices.push(slice);
  }
  const exe = path.join(dir, 'box-of-synths-mcp');
  run('lipo', ['-create', ...slices, '-output', exe]);
  run('codesign', ['--force', '-s', '-', exe]);   // ad hoc, so it runs here; the pkg script signs it properly
  stage(dir);
}
if (TARGETS.includes('linux')) {
  const dir = path.join(OUT, 'linux'); mkdirSync(dir, { recursive: true });
  const exe = path.join(dir, 'box-of-synths-mcp');
  copyFileSync(nodeFromTarball('linux-x64'), exe); chmodSync(exe, 0o755);
  inject(exe);
  stage(dir);
}
if (TARGETS.includes('windows')) {
  const dir = path.join(OUT, 'windows'); mkdirSync(dir, { recursive: true });
  const exe = path.join(dir, 'box-of-synths-mcp.exe');
  copyFileSync(fetchChecked('win-x64/node.exe'), exe);
  stripAuthenticode(exe);   // node.exe arrives signed by its maker; signtool refuses a file whose old signature no longer fits
  inject(exe);              // the release script on the build PC signs the result
  stage(dir);
}
rmSync(work, { recursive: true, force: true });
writeFileSync(path.join(OUT, 'BUILD.json'), JSON.stringify({ server: VERSION, node: NODE_VERSION, targets: TARGETS, built: new Date().toISOString() }, null, 2) + '\n');
console.log(`\nBuilt the self-contained MCP program ${VERSION} on Node ${NODE_VERSION}: ${OUT}`);
