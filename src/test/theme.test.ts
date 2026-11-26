import test from 'node:test';
import assert from 'node:assert/strict';
import { makeTheme, normalizeHexColor, DEFAULT_THEME_COLORS, THEME_KEYS } from '../lib/theme.js';

test('normalizeHexColor accepts 6-digit and 8-digit hex, with or without #', () => {
  assert.equal(normalizeHexColor('#5FD08A'), '#ff5fd08a');
  assert.equal(normalizeHexColor('5FD08A'), '#ff5fd08a');
  assert.equal(normalizeHexColor('#8069AFBF'), '#8069afbf');
  assert.equal(normalizeHexColor('8069AFBF'), '#8069afbf');
});

test('normalizeHexColor rejects malformed input', () => {
  for (const bad of ['not-a-color', '#12345', '#1234567', '', '#gggggg']) {
    assert.equal(normalizeHexColor(bad), null, `expected null for ${JSON.stringify(bad)}`);
  }
});

test('make_theme with no input returns the full moss defaults and id "custom"', () => {
  const { theme, warnings } = makeTheme({});
  assert.equal(theme.id, 'custom');
  assert.equal(theme.name, 'CUSTOM');
  assert.equal(theme.author, '');
  for (const key of THEME_KEYS) assert.equal((theme as any)[key], DEFAULT_THEME_COLORS[key]);
  assert.deepEqual(warnings, []);
});

test('every key is present in the output regardless of input', () => {
  const { theme } = makeTheme({ colors: { accent: '#ff0000' } });
  for (const key of THEME_KEYS) assert.ok(key in theme, `missing ${key}`);
});

test('valid overrides normalize to lowercase #aarrggbb', () => {
  const { theme, warnings } = makeTheme({ id: 'sunset', colors: { accent: '#FF8800', ink: '80101010' } });
  assert.equal(theme.accent, '#ffff8800');
  assert.equal(theme.ink, '#80101010');
  assert.deepEqual(warnings, []);
});

test('invalid hex values are reported as warnings and fall back to the default', () => {
  const { theme, warnings } = makeTheme({ colors: { accent: 'not-a-color' } });
  assert.equal(theme.accent, DEFAULT_THEME_COLORS.accent);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /accent/);
});

test('name defaults to id.toUpperCase() when omitted', () => {
  const { theme } = makeTheme({ id: 'dusk-two' });
  assert.equal(theme.name, 'DUSK-TWO');
});

test('an explicit name is kept as-is', () => {
  const { theme } = makeTheme({ id: 'dusk-two', name: 'Dusk II' });
  assert.equal(theme.name, 'Dusk II');
});
