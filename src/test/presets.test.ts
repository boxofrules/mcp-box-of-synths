import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { slugify, listPresets, getPreset, savePreset } from '../lib/presets.js';

// presetLibraryDir() reads BOSYN_PRESET_DIR fresh on every call, so pointing it at a
// scratch directory for the whole file keeps every test here away from a real
// ~/Music folder.
const scratch = mkdtempSync(path.join(tmpdir(), 'bosyn-presets-'));
process.env.BOSYN_PRESET_DIR = scratch;
test.after(() => {
  delete process.env.BOSYN_PRESET_DIR;
  rmSync(scratch, { recursive: true, force: true });
});

test('slugify matches PresetStore::slugify (lowercase, retain a-z0-9 space-dash-underscore, spaces to dashes)', () => {
  assert.equal(slugify('Jump Lead'), 'jump-lead');
  assert.equal(slugify('Blade Runner (Main Titles)!!'), 'blade-runner-main-titles');
  assert.equal(slugify('  Multi   Space  '), '--multi---space--');
  assert.equal(slugify('####'), 'patch'); // empty after stripping -> "patch"
  assert.equal(slugify(''), 'patch');
});

test('listPresets is empty on a fresh library dir', () => {
  assert.deepEqual(listPresets(), []);
});

test('save_preset writes the slugified file and forces the patch\'s name field', () => {
  const result = savePreset({ name: 'ignored on input', family: 'lead' }, 'Jump Lead');
  assert.equal(result.saved, true);
  assert.equal(result.slug, 'jump-lead');
  assert.ok(result.file?.endsWith('jump-lead.json'));

  const onDisk = JSON.parse(readFileSync(result.file!, 'utf8'));
  assert.equal(onDisk.name, 'Jump Lead', 'name is forced to the save_preset name arg');
  assert.equal(onDisk.family, 'lead');
});

test('list_presets sees the saved preset', () => {
  const all = listPresets();
  assert.equal(all.length, 1);
  assert.equal(all[0].slug, 'jump-lead');
  assert.equal(all[0].name, 'Jump Lead');
});

test('get_preset resolves by slug and by display name, case-insensitively', () => {
  const bySlug = getPreset('jump-lead');
  assert.equal(bySlug.found, true);
  assert.equal((bySlug.patch as any).name, 'Jump Lead');

  const byName = getPreset('jump lead'); // not a valid slug shape on its own, falls through to name match
  assert.equal(byName.found, true);
  assert.equal(byName.slug, 'jump-lead');

  const byNameCase = getPreset('JUMP LEAD');
  assert.equal(byNameCase.found, true);
});

test('get_preset reports not-found with the available list', () => {
  const result = getPreset('does not exist');
  assert.equal(result.found, false);
  assert.ok(result.available?.some((p) => p.slug === 'jump-lead'));
});

test('save_preset refuses to overwrite without overwrite: true', () => {
  const result = savePreset({ name: 'x' }, 'Jump Lead');
  assert.equal(result.saved, false);
  assert.match(result.reason ?? '', /already exists/);
  // original untouched
  const onDisk = JSON.parse(readFileSync(path.join(scratch, 'jump-lead.json'), 'utf8'));
  assert.equal(onDisk.family, 'lead');
});

test('save_preset overwrites when overwrite: true is passed', () => {
  const result = savePreset({ name: 'x', family: 'bass' }, 'Jump Lead', true);
  assert.equal(result.saved, true);
  const onDisk = JSON.parse(readFileSync(path.join(scratch, 'jump-lead.json'), 'utf8'));
  assert.equal(onDisk.family, 'bass');
});

test('list_presets ignores dotfiles and the Racks/ subdirectory (non-recursive *.json glob)', () => {
  writeFileSync(path.join(scratch, '.cloud-cache.json'), JSON.stringify({ presets: [] }));
  mkdirSync(path.join(scratch, 'Racks'), { recursive: true });
  writeFileSync(path.join(scratch, 'Racks', 'a-rack.json'), JSON.stringify({ name: 'A Rack', rows: [] }));

  const all = listPresets();
  assert.equal(all.length, 1, 'only the one top-level, non-dotfile preset should be listed');
  assert.equal(all[0].slug, 'jump-lead');
});

test('save_preset creates the library directory if it does not exist yet', () => {
  const freshDir = path.join(scratch, 'not-yet-created');
  const prev = process.env.BOSYN_PRESET_DIR;
  process.env.BOSYN_PRESET_DIR = freshDir;
  try {
    const result = savePreset({ name: 'x' }, 'Fresh One');
    assert.equal(result.saved, true);
    assert.deepEqual(listPresets().map((p) => p.slug), ['fresh-one']);
  } finally {
    process.env.BOSYN_PRESET_DIR = prev;
  }
});
