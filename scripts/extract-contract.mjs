#!/usr/bin/env node
// Regenerates the two files that keep this server level with the app:
//
//   data/params.generated.json    the app's own parameter registry, as `BoSynTest params` prints it
//   data/contract.generated.json  the closed word lists of the recipe (waves, LFO shapes, modulation
//                                 sources and targets, macro targets, effect tiles, vowels), read
//                                 from the app's source
//
//   node scripts/extract-contract.mjs
//   Env: BOSYN_SOURCE_DIR  the inst-box-of-synths checkout (default ../inst-box-of-synths)
//        BOSYN_BINARY      its built BoSynTest (default <source>/build/BoSynTest_artefacts/Release/BoSynTest)
//
// Run it whenever the app's recipe or registry changes, then `npm test`: src/test/contract.test.ts
// fails if the two files and the code disagree. (26 Nov 2026: the server had drifted to schema 2
// while the app wrote schema 3, and rejected nearly every sound the app saved.)
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = process.env.BOSYN_SOURCE_DIR ?? path.resolve(ROOT, '..', 'inst-box-of-synths');
const BIN = process.env.BOSYN_BINARY ?? path.join(SRC, 'build', 'BoSynTest_artefacts', 'Release', 'BoSynTest');
const read = (f) => readFileSync(path.join(SRC, 'Source', f), 'utf8');
const all = (text, re) => [...text.matchAll(re)].map((m) => m[1]);
const uniq = (a) => [...new Set(a)];
const need = (name, list, min) => { if (list.length < min) throw new Error(`${name}: found ${list.length}, expected at least ${min}; the source shape changed`); return list; };

const recipe = read('SynthRecipe.h');
const bank = read('WaveBank.h');
const mod = read('ModMatrix.h');
const formant = read(path.join('fx', 'Formant.h'));

const firstArray = (text, re) => { const m = text.match(re); if (!m) throw new Error(`pattern not found: ${re}`); return all(m[1], /"([^"]*)"/g); };
const classicWaves = firstArray(recipe, /static const char\* WN\[\] = \{([^}]*)\}/);
const classicLfo = firstArray(recipe, /static const char\* LN\[\] = \{([^}]*)\}/);
const bankSlugs = need('bank waves', all(bank, /(?:spectrum|shaped) \("([a-z0-9_]+)"/g), 40);
const schema = Number(recipe.match(/kSchemaVersion = (\d+)/)[1]);
const granularSchema = Number(recipe.match(/kGranularSchemaVersion = (\d+)/)[1]);
const lfoCount = Number(recipe.match(/std::array<LfoSpec, (\d+)> lfos/)[1]);

const contract = {
  $generatedBy: 'scripts/extract-contract.mjs',
  schema, granular_schema: granularSchema, lfo_count: lfoCount,
  waves: [...classicWaves, ...bankSlugs],
  classic_waves: classicWaves.length,
  lfo_shapes: [...classicLfo, ...bankSlugs],
  lfo_dests: firstArray(recipe, /static const char\* DN\[\] = \{([^}]*)\}/),
  filter_types: firstArray(recipe, /static const char\* FN\[\] = \{([^}]*)\}/),
  filter2_types: firstArray(recipe, /filter2TypeName \(int t\) \{ const char\* n\[\] = \{([^}]*)\}/),
  filter2_routings: ['serial', 'parallel'],
  pitch_env_dests: firstArray(recipe, /pitchEnvDestName \(int d\) \{ const char\* n\[\] = \{([^}]*)\}/),
  sync: ['', ...firstArray(recipe, /static const juce::StringArray n \{([^}]*)\}/).slice(1)],
  width_modes: ['quiet', 'calm', 'present', 'deep'],
  vowels: firstArray(formant, /slugs\(\) \{ static const char\* n\[kCount\] \{([^}]*)\}/),
  link_sources: need('link sources', all(mod, /\{ ModSource::\w+,\s*"([a-z0-9_]+)"/g), 8),
  link_targets: need('link targets', all(mod, /\{ ModTarget::\w+,\s*"([a-z0-9_.]+)"/g), 20),
  control_targets: need('control targets', uniq(all(recipe, /\bt == "([a-z0-9_.]+)"/g)), 20),
  fx_refs: need('fx refs', uniq(all(recipe, /slot\.ref == "(fx\.[a-z0-9_]+)"/g)), 10),
};
writeFileSync(path.join(ROOT, 'data', 'contract.generated.json'), JSON.stringify(contract, null, 2) + '\n');
console.log(`contract: schema ${schema}/${granularSchema}, ${contract.waves.length} waves, ${contract.lfo_shapes.length} LFO shapes, ${contract.link_sources.length} sources, ${contract.link_targets.length} link targets, ${contract.control_targets.length} macro targets, ${contract.fx_refs.length} tiles`);

if (!existsSync(BIN)) { console.log(`params: skipped, no BoSynTest at ${BIN}`); process.exit(0); }
const tidy = (n) => (typeof n === 'number' ? Number(n.toPrecision(7)) : n);   // the registry holds floats: 0.050000000745 is 0.05
const params = JSON.parse(execFileSync(BIN, ['params'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 16 * 1024 * 1024 }))
  .map((p) => { const o = { id: p.id, label: p.label, group: p.group, kind: p.kind, min: tidy(p.min), max: tidy(p.max), default: tidy(p.default) }; if (p.unit) o.unit = p.unit; if (Array.isArray(p.choices) && p.choices.length) o.choices = p.choices; return o; });
writeFileSync(path.join(ROOT, 'data', 'params.generated.json'), JSON.stringify({ $generatedBy: 'scripts/extract-contract.mjs', $source: 'BoSynTest params', count: params.length, params }, null, 2) + '\n');
console.log(`params: ${params.length}`);
