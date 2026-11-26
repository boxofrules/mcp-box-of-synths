import test from 'node:test';
import assert from 'node:assert/strict';
import { presetJsonUrl, unwrapPreset } from '../lib/site.js';

test('a preset page on the site becomes its JSON endpoint', () => {
  assert.equal(presetJsonUrl('https://boxofsynths.com/presets/warm-pad'), 'https://boxofsynths.com/api/v1/presets/warm-pad');
  assert.equal(presetJsonUrl('https://boxofsynths.com/presets/warm-pad/'), 'https://boxofsynths.com/api/v1/presets/warm-pad');
  assert.equal(presetJsonUrl('http://127.0.0.1:8000/presets/warm-pad?x=1'), 'http://127.0.0.1:8000/api/v1/presets/warm-pad');
});

test('a download link, the API itself and other links pass through as typed', () => {
  assert.equal(presetJsonUrl('https://boxofsynths.com/presets/warm-pad/download'), 'https://boxofsynths.com/presets/warm-pad/download');
  assert.equal(presetJsonUrl('https://boxofsynths.com/api/v1/presets/warm-pad'), 'https://boxofsynths.com/api/v1/presets/warm-pad');
  assert.equal(presetJsonUrl('https://example.com/sounds/lead.json'), 'https://example.com/sounds/lead.json');
  assert.equal(presetJsonUrl('not a url'), 'not a url');
});

test("the site's wrapper unwraps to the recipe; a bare recipe is left alone", () => {
  const wrapped = { name: 'Warm Pad', patch: { schema: 3, name: 'Warm Pad' } };
  assert.deepEqual(unwrapPreset(wrapped), { schema: 3, name: 'Warm Pad' });
  assert.deepEqual(unwrapPreset({ schema: 3, name: 'Warm Pad' }), { schema: 3, name: 'Warm Pad' });
  assert.deepEqual(unwrapPreset({ rows: [] }), { rows: [] });
});
