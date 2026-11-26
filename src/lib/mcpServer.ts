// Builds the McpServer instance: all 25 tool registrations. Kept separate from
// server.ts (the express/HTTP transport wiring) so tests can build and exercise a
// server in-process (via InMemoryTransport) without opening a real network listener.
import { z } from 'zod';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

import { allParams, findParam, paramGroups, resolveValue, type ParamDef } from './params.js';
import { buildPatchSchema } from './schema.js';
import { loadKnowledgeBase, searchKnowledge, type KnowledgeKind } from './knowledge.js';
import { design } from './designer.js';
import { canonicalize, parsePatch, serializePatch } from './recipe.js';
import { renderPatch, runDesignCrossCheck } from './binary.js';
import { validatePatch } from './validate.js';
import { THEME_KEYS, makeTheme } from './theme.js';
import { getPreset, listPresets, savePreset } from './presets.js';
import { NAMED_SHAPES, drawWave, loadPatchIntoPlugin, pluginStatus, readRequests, requestDesign, setPluginTheme, shapeToSamples, useDrawTake } from './plugin.js';
import { buildCapabilities, contractVersion, serverVersion } from './capabilities.js';
import { runtimeFacts } from './runtime.js';
import { clampPatch } from './clamp.js';
import { matchArchitecture, matchIconic } from './designer.js';
import { licenceState } from './licence.js';
import { fetchPatchFromUrl, listAnalyses } from './site.js';

const text = (value: string) => ({ content: [{ type: 'text' as const, text: value }] });
const json = (value: unknown) => text(JSON.stringify(value, null, 2));
const errorText = (value: string) => ({ isError: true as const, content: [{ type: 'text' as const, text: value }] });

// James, 9 Sep 2026: "be sure to lock MCP if not activated". Box Of Synths is a licensed
// plugin now; every write/design/knowledge/render tool needs an activated machine. These five
// stay open unconditionally: they are pure contract descriptors (no knowledge base, no
// library, no design, nothing player-specific) plus the two status tools an agent needs
// precisely to find out *why* it is locked and whether the plugin is even open. See
// README.md/CLAUDE.md's Activation section for the full reasoning per tool.
const OPEN_TOOLS = new Set([
  'get_capabilities', // states the licence/gate status itself -- must work when locked
  'contract_version', // the schema handshake; no player or KB data
  'plugin_status', // tells an agent whether an instance is open and why MCP is locked
  'list_params', // the parameter registry's shape -- describes the contract, not a synth
  'get_schema', // the patch JSON Schema -- describes the contract, not a synth
]);

function licenceGateResult() {
  const info = licenceState();
  return errorText(
    `Box Of Synths is not activated on this machine (state: ${info.state}). Activate the plugin ` +
      'with your licence key, then try again. Get a key at https://boxofsynths.com/buy',
  );
}

/** Drops the get/set closures and rawValues before serializing a ParamDef -- those
 *  are implementation details, not part of the id/label/.../choices metadata contract. */
function stripAccessors(def: ParamDef) {
  const { get: _get, set: _set, rawValues: _rawValues, ...meta } = def;
  return meta;
}

export function buildServer(): McpServer {
  const server = new McpServer({ name: 'box-of-synths-mcp', version: serverVersion() });

  // Every tool below is registered through this instead of server.registerTool directly, so
  // the licence gate is one place, not 24. Gated tools check activation before the real
  // handler ever runs; OPEN_TOOLS bypass the check entirely (see its comment above).
  const registerTool: McpServer['registerTool'] = ((name: string, config: unknown, handler: (...a: unknown[]) => unknown) => {
    if (OPEN_TOOLS.has(name)) return server.registerTool(name, config as never, handler as never);
    const gated = (...args: unknown[]) => {
      const info = licenceState();
      if (!info.activated) return licenceGateResult();
      return handler(...args);
    };
    return server.registerTool(name, config as never, gated as never);
  }) as McpServer['registerTool'];

  // ---------------------------------------------------------------- get_capabilities
  registerTool(
    'get_capabilities',
    {
      title: 'What this build can do',
      description:
        'The capability descriptor: every closed vocabulary in the recipe contract (families, waves, filter ' +
        'types, control and link targets, slot kinds, fx refs, modules, theme keys), the hard limits, the size ' +
        'of the parameter registry and knowledge base, which optional features are available on this machine ' +
        'right now (auditioning needs the built binary; the plugin bridge reports whether an instance is open; ' +
        'analyses reports whether a Waveform Analyser site token is configured, for list_analyses), ' +
        'and the suggested order of calls. Start here: one call and you can write a valid patch without guessing ' +
        'a spelling. This server never calls a model of its own -- you are the model.',
      inputSchema: {},
    },
    async () => json(buildCapabilities(await runtimeFacts())),
  );

  // ---------------------------------------------------------------- contract_version
  registerTool(
    'contract_version',
    {
      title: 'Recipe contract version',
      description:
        'The small handshake under get_capabilities: which recipe schema this server stamps on what it writes, ' +
        'and the oldest it will still read. Pass the highest schema you understand as `client` and it says ' +
        'plainly whether the two can interoperate, so a mismatch is caught here with a sentence explaining it ' +
        'rather than downstream as a pile of validation errors.',
      inputSchema: {
        client: z
          .number()
          .optional()
          .describe('Optional: the highest recipe schema version you understand. Omit to just read the contract.'),
      },
    },
    async ({ client }) => json(contractVersion(client)),
  );

  // ---------------------------------------------------------------- list_params
  registerTool(
    'list_params',
    {
      title: 'List parameters',
      description:
        'The full Box Of Synths parameter registry (ported from SynthParams.h): id, label, group, kind, ' +
        'min, max, default, unit, choices. Optional group filter (see the "group" values returned).',
      inputSchema: {
        group: z.string().optional().describe('Only return params in this group, e.g. "FILTER" (case-insensitive).'),
      },
    },
    async ({ group }) => {
      const all = allParams();
      const filtered = group ? all.filter((p) => p.group.toLowerCase() === group.toLowerCase()) : all;
      if (group && filtered.length === 0) {
        return json({
          params: [],
          error: `No params in group "${group}". Known groups: ${paramGroups().join(', ')}`,
        });
      }
      return json({ count: filtered.length, groups: paramGroups(), params: filtered.map(stripAccessors) });
    },
  );

  // ---------------------------------------------------------------- get_schema
  registerTool(
    'get_schema',
    {
      title: 'Get patch schema',
      description:
        'The Box Of Synths patch recipe as a real JSON Schema (2020-12) document, derived from SynthRecipe.h: ' +
        'schema version 3 (4 when granular is enabled): three LFOs, a second filter, the pitch envelope, tune, ' +
        'the comp/reverb/ott/fold modules, the IR block, slots, and the on flag on controls.',
      inputSchema: {},
    },
    async () => json(buildPatchSchema()),
  );

  // ---------------------------------------------------------------- search_knowledge
  registerTool(
    'search_knowledge',
    {
      title: 'Search knowledge base',
      description:
        'Text search over the synth knowledge base (synths, iconic, fx, drum_machines, genres, glossary), ranked by token overlap ' +
        "(same idea as the plugin's own KnowledgeBase::excerpt retrieval).",
      inputSchema: {
        query: z.string().min(1).describe('Free text, e.g. "TB-303 acid" or "Van Halen Jump".'),
        kind: z
          .enum(['synths', 'iconic', 'fx', 'drum_machines', 'genres', 'glossary'])
          .optional()
          .describe('Restrict to one knowledge array. Default: search all four.'),
        limit: z.number().int().min(1).max(50).optional().describe('Max results, default 8, max 50.'),
      },
    },
    async ({ query, kind, limit }) => {
      const results = searchKnowledge(query, { kind: kind as KnowledgeKind | undefined, limit });
      return json({ query, kind: kind ?? 'all', count: results.length, results });
    },
  );

  // ---------------------------------------------------------------- resolve_identity
  registerTool(
    'resolve_identity',
    {
      title: 'Resolve a request to a record and a synth',
      description:
        'Runs the designer\'s own identity gate over a free-text request and reports what it matched, without ' +
        'designing anything: the one iconic record (artist/song) the gate elected, and the one synth ' +
        'architecture, each with its score. This is the retrieval-only path -- use it to decide what a request ' +
        'is actually about before you write the patch yourself. It is the same matcher design_patch uses, so ' +
        'what you are told was matched is what would be matched. `alternatives` is a plain token-overlap ' +
        'ranking (the same as search_knowledge), NOT the gate: those entries were not elected, and are offered ' +
        'only as near misses to choose from.',
      inputSchema: {
        request: z.string().min(1).describe('Free text, e.g. "that Van Halen Jump brass sound" or "a 303 acid line".'),
        alternatives: z
          .number()
          .int()
          .min(0)
          .max(20)
          .optional()
          .describe('How many near misses to list per kind. Default 5, 0 for none.'),
      },
    },
    async ({ request, alternatives }) => {
      const kb = loadKnowledgeBase();
      const icon = matchIconic(request, kb.iconic);
      const arch = matchArchitecture(request, kb.synths);
      const n = alternatives ?? 5;

      return json({
        request,
        iconic: icon ? { score: icon.score, entry: icon.entry } : null,
        architecture: arch ? { score: arch.score, entry: arch.entry } : null,
        matched: Boolean(icon || arch),
        ...(icon || arch
          ? {}
          : {
              note:
                'The gate elected nothing: the request named no record and no synth it recognises. That is a ' +
                'normal outcome -- design_patch would fall through to its mood and keyword rules. Try ' +
                'search_knowledge for a looser look, or just write the patch from get_schema and list_params.',
            }),
        ...(n > 0
          ? {
              alternatives: {
                iconic: searchKnowledge(request, { kind: 'iconic', limit: n }),
                synths: searchKnowledge(request, { kind: 'synths', limit: n }),
              },
            }
          : {}),
      });
    },
  );

  // ---------------------------------------------------------------- design_patch
  registerTool(
    'design_patch',
    {
      title: 'Design a patch',
      description:
        "Turns a natural-language request into a complete, valid patch JSON, using a TypeScript port of the " +
        "plugin's offline rule-based designer (OfflineDesigner) against the bundled knowledge base. When " +
        'BOSYN_BINARY points at a built BoSynTest, its `design "<request>"` summary is fetched too as a ' +
        'best-effort cross-check (see nativeCheck) -- it cannot be the source of the patch itself, since it ' +
        'only prints a few summary fields, not JSON (verified by reading tools/test.cpp).',
      inputSchema: {
        request: z.string().min(1).describe('Natural-language patch request, e.g. "warm analog pad" or "Jump lead".'),
        family: z
          .enum(['lead', 'bass', 'pad', 'pluck', 'keys', 'arp', 'fx'])
          .optional()
          .describe('Override the inferred family.'),
      },
    },
    async ({ request, family }) => {
      const kb = loadKnowledgeBase();
      const raw = design(request, kb);
      if (family) raw.family = family;
      // The designer's output goes through the same clamp as anything else written anywhere.
      // It should already be in range -- it builds from database records -- so `clamped` is
      // normally empty, and a non-empty one is a bug in the designer worth seeing.
      const { patch, changes: clamped } = clampPatch(canonicalize(raw));
      const nativeCheck = await runDesignCrossCheck(request).catch((err) => ({
        attempted: false as const,
        binaryPath: '',
        ok: false as const,
        error: err instanceof Error ? err.message : String(err),
      }));
      return json({
        patch,
        source: 'offline-designer (TypeScript port of OfflineDesigner)',
        ...(clamped.length ? { clamped } : {}),
        nativeCheck,
      });
    },
  );

  // ---------------------------------------------------------------- render_patch
  registerTool(
    'render_patch',
    {
      title: 'Render a patch',
      description:
        "Renders a patch (or a whole rack) to a WAV file via the plugin repo's BoSynTest console tool " +
        '(`render <patch.json> <out.wav> [notes] [seconds] --json`) and returns the file path plus the ' +
        "binary's own measurements: duration, sample rate, peak, RMS, peak dBFS, whether the audio is finite, " +
        'and the notes played. Returns a clear structured error (never throws) if the binary is missing, the ' +
        'patch could not be read, or the invocation otherwise failed.',
      inputSchema: {
        patch: z.unknown().describe('A patch JSON (as from design_patch, get_preset, etc) or a whole rack.'),
        notes: z
          .array(z.number().int().min(0).max(127))
          .min(1)
          .optional()
          .describe('MIDI note numbers to sound together (a chord). Default: 60,64,67 (a C major triad).'),
        seconds: z
          .number()
          .min(0.25)
          .max(60)
          .optional()
          .describe('Render duration in seconds, clamped 0.25-60. The note(s) are held for the first 65%. Default 4.'),
      },
    },
    async ({ patch, notes, seconds }) => json(await renderPatch(patch, { notes, seconds })),
  );

  // ---------------------------------------------------------------- validate_patch
  registerTool(
    'validate_patch',
    {
      title: 'Validate a patch',
      description:
        'Validates a patch JSON against the recipe contract natively (no shell-out): field types, enum values ' +
        'and numeric ranges (cross-referenced from the parameter registry). Returns {valid, errors[], warnings[]}: ' +
        'wrong shapes, wrong types and words outside a closed list are errors; a number outside its range is a ' +
        'warning and does not make the patch invalid.',
      inputSchema: {
        patch: z.unknown().describe('The patch JSON to validate.'),
      },
    },
    async ({ patch }) => json(validatePatch(patch)),
  );

  // ---------------------------------------------------------------- clamp_patch
  registerTool(
    'clamp_patch',
    {
      title: 'Clamp a patch into the contract',
      description:
        'The forgiving counterpart to validate_patch. Takes anything patch-shaped and returns the canonical ' +
        'patch the plugin would load: defaults filled, types coerced, unrecognised fields carried through untouched, and every ' +
        'addressable parameter pulled into its registry range. It does not do this silently -- `changes` names ' +
        'every value you supplied that was clamped or dropped, with its path, so you can see that your 40000 Hz ' +
        'cutoff became 18000 rather than wondering why the patch sounds wrong. What clamping cannot repair is ' +
        'reported too: a bad closed-vocabulary value (wave, filter type) is left alone rather than ' +
        'guessed at, and listed in `remaining_errors`; leftover range warnings come back as `remaining_warnings`. Use this while iterating; use validate_patch when you ' +
        'want to be told no instead of being repaired.',
      inputSchema: {
        patch: z.unknown().describe('The patch JSON to canonicalise.'),
      },
    },
    async ({ patch }) => json(clampPatch(patch)),
  );

  // ---------------------------------------------------------------- set_param
  registerTool(
    'set_param',
    {
      title: 'Set a parameter',
      description:
        'Sets one parameter (by registry id, see list_params) on a patch to value, clamped to the registry\'s ' +
        'min/max and honouring choice/bool/int kinds (choice accepts either the display label or the raw ' +
        'recipe string, e.g. "LP24" or "lp24"). Returns the modified, canonical patch JSON.',
      inputSchema: {
        patch: z.unknown().describe('The patch JSON to modify.'),
        id: z.string().describe('A parameter id from list_params, e.g. "filter.cutoff_hz".'),
        value: z.unknown().describe('The new value: a number, or for choice/bool kinds a string is also accepted.'),
      },
    },
    async ({ patch, id, value }) => {
      const def = findParam(id);
      if (!def) {
        return json({ ok: false, error: `Unknown param id "${id}". Call list_params for the full list.` });
      }
      let numericValue: number;
      try {
        numericValue = resolveValue(def, value);
      } catch (err) {
        return json({ ok: false, error: err instanceof Error ? err.message : String(err) });
      }
      const internal = parsePatch(patch);
      def.set(internal, numericValue);
      const out = serializePatch(internal);

      let note: string | undefined;
      const oscMatch = /^osc([1-3])\./.exec(id);
      if (oscMatch && Number(oscMatch[1]) > internal.numOscs) {
        note = `osc${oscMatch[1]} was set, but the patch's oscs.count is ${internal.numOscs}, so it won't appear in the serialized patch until oscs.count is raised (set_param id "oscs.count").`;
      }

      return json({ ok: true, id, appliedValue: def.get(internal), patch: out, ...(note ? { note } : {}) });
    },
  );

  // ---------------------------------------------------------------- add_slot / remove_slot
  registerTool(
    'add_slot',
    {
      title: 'Add a control slot',
      description:
        "Pins a registry parameter (see list_params) onto a patch's user-visible slots row. Replaces an " +
        'existing slot for the same param rather than duplicating it.',
      inputSchema: {
        patch: z.unknown().describe('The patch JSON to modify.'),
        param: z.string().describe('A parameter id from list_params, e.g. "filter.res".'),
        label: z.string().optional().describe("Display label. Defaults to the registry's label for this param."),
      },
    },
    async ({ patch, param, label }) => {
      const def = findParam(param);
      if (!def) {
        return json({ ok: false, error: `Unknown param id "${param}". Call list_params for the full list.` });
      }
      const internal = parsePatch(patch);
      internal.slots = internal.slots.filter((s) => !(s.kind === 'param' && s.ref === param));
      internal.slots.push({ kind: 'param', ref: param, label: label ?? def.label, locked: false, bypassed: false, position: -1 });
      return json({ ok: true, patch: serializePatch(internal) });
    },
  );

  registerTool(
    'remove_slot',
    {
      title: 'Remove a control slot',
      description: "Removes a parameter from a patch's slots row, if present.",
      inputSchema: {
        patch: z.unknown().describe('The patch JSON to modify.'),
        param: z.string().describe('The parameter id to remove from slots.'),
      },
    },
    async ({ patch, param }) => {
      const internal = parsePatch(patch);
      const before = internal.slots.length;
      internal.slots = internal.slots.filter((s) => !(s.kind === 'param' && s.ref === param));
      return json({ ok: true, removed: before - internal.slots.length, patch: serializePatch(internal) });
    },
  );

  // ---------------------------------------------------------------- make_theme
  registerTool(
    'make_theme',
    {
      title: 'Make a theme',
      description:
        'Builds a valid Box Of Synths theme JSON (Source/Theme.h) from a set of colours: validates hex values ' +
        '(#rrggbb or #aarrggbb) and fills any missing or invalid keys with the built-in "moss" defaults.',
      inputSchema: {
        id: z.string().optional().describe('Theme id (used as the filename if saved). Defaults to "custom".'),
        name: z.string().optional().describe('Display name. Defaults to id.toUpperCase().'),
        author: z.string().optional(),
        colors: z
          .record(z.enum(THEME_KEYS), z.string())
          .optional()
          .describe(`Any of: ${THEME_KEYS.join(', ')}. Each a hex colour, "#rrggbb" or "#aarrggbb".`),
      },
    },
    async ({ id, name, author, colors }) => json(makeTheme({ id, name, author, colors })),
  );

  // ---------------------------------------------------------------- list_presets / get_preset
  registerTool(
    'list_presets',
    {
      title: 'List presets',
      description: "Lists the user's local preset library (~/Music/Box of Rules/Synths/*.json). Read-only.",
      inputSchema: {},
    },
    async () => json({ presets: listPresets() }),
  );

  registerTool(
    'get_preset',
    {
      title: 'Get a preset',
      description: "Returns one preset's full patch JSON by name or slug (see list_presets). Read-only.",
      inputSchema: {
        name: z.string().describe('A preset name or slug, e.g. "Jump Lead" or "jump-lead".'),
      },
    },
    async ({ name }) => {
      const result = getPreset(name);
      if (!result.found) {
        return json({
          found: false,
          error: `No preset matching "${name}".`,
          available: result.available?.map((p) => ({ slug: p.slug, name: p.name, family: p.family })),
        });
      }
      return json(result);
    },
  );

  // ---------------------------------------------------------------- save_preset
  registerTool(
    'save_preset',
    {
      title: 'Save a preset',
      description:
        'Writes a patch JSON into the local preset library, slugified the same way the plugin does ' +
        '(lowercase, keep a-z0-9 space dash underscore, spaces to dashes). Refuses to overwrite unless ' +
        'overwrite: true. The patch is clamped on the way in, so what lands on disk is in range and the ' +
        'file, the dials and what you hear agree; anything that had to move comes back in `clamped`.',
      inputSchema: {
        patch: z.unknown().describe('The patch JSON to save.'),
        name: z.string().min(1).describe('Preset name. Also stamped into the saved patch\'s "name" field.'),
        overwrite: z.boolean().optional().describe('Set true to replace an existing preset with the same slug.'),
      },
    },
    async ({ patch, name, overwrite }) => {
      const { patch: safe, changes: clamped } = clampPatch(patch);
      return json({ ...savePreset(safe, name, overwrite ?? false), ...(clamped.length ? { clamped } : {}) });
    },
  );

  // ---------------------------------------------------------------- list_analyses
  // James, 9 Sep 2026: Box Of Synths and the Waveform Analyser share one account and one token
  // wallet. boxofsynths.com's GET /api/v1/analyses (src/lib/site.ts) reads the player's saved
  // Waveform Analyser runs, so a design can be aimed at a real recording's measured fingerprint
  // instead of only its words -- pass a run's uuid as analysis_run to plugin_request_design.
  registerTool(
    'list_analyses',
    {
      title: 'List Waveform Analyser runs',
      description:
        "The player's Waveform Analyser runs from boxofsynths.com (Box Of Synths and the Waveform Analyser " +
        'share one account and token wallet): uuid, type, label, file, finished_at, and each run\'s measured ' +
        'summary (duration, spectral centroid/rolloff/bandwidth/flatness, band percentages, LUFS, crest ' +
        "factor, dynamic range, harmonic ratio, fundamental, inharmonicity, zero-crossing rate, tempo). Pass " +
        "a run's uuid as analysis_run to plugin_request_design to aim the hosted designer at that recording. " +
        'Returns a clear structured error (never throws) when there is no site token on this machine, the ' +
        'token is not live (401), the site is unreachable, or it reports no analyses available.',
      inputSchema: {},
    },
    async () => json(await listAnalyses()),
  );

  // ---------------------------------------------------------------- the running plugin
  // James, 5 Sep 2026: "allow an MCP too so local agents can communicate with this", and 6 Sep:
  // "we need an MCP mode so we know another source is managing the synth". The plugin watches
  // <library>/Inbox, writes <library>/Outbox when its method is MCP, and keeps status.json (plugin.ts).
  registerTool(
    'plugin_status',
    {
      title: 'Plugin status',
      description: "What the running Box Of Synths instance is doing: version, method, whether it is in MCP mode (agent_mode), the sound on the synth, the requests waiting in its Outbox, and `licence` (state, activated, source) -- why every other tool is locked or open on this machine. Read from <library>/status.json; says so if no instance seems to be open.",
      inputSchema: {},
    },
    async () => json({ ...pluginStatus(), licence: licenceState() }),
  );

  registerTool(
    'plugin_read_requests',
    {
      title: "Read the player's requests",
      description: "The requests the player typed while the plugin's method is MCP, oldest first: id, the words, whether it is a revision, the current patch and their standing note. Design one (design_patch or your own judgement), then answer it with plugin_load_patch { patch, answers: id }.",
      inputSchema: {},
    },
    async () => json({ requests: readRequests() }),
  );

  registerTool(
    'plugin_load_patch',
    {
      title: 'Load a patch into the plugin',
      description: "Drops a patch JSON in the plugin's Inbox; a running instance puts it on the synth as one undo step and says so in the chat. Pass `answers` with a request id from plugin_read_requests to answer that request (it is cleared from the Outbox), and `note` for a line in the chat. The patch is clamped on the way in, so the dials the player sees match what the engine will do with it; anything that had to move comes back in `clamped`. Validate first (validate_patch) if you want to be told no rather than repaired.",
      inputSchema: {
        patch: z.record(z.unknown()).optional().describe('A patch JSON (schema 3). Either this or `url`.'),
        url: z
          .string()
          .optional()
          .describe(
            'A preset page on boxofsynths.com (the Copy URL on each preset page), or a link to a patch or rack JSON. ' +
              'Fetched and loaded instead of `patch`.',
          ),
        answers: z.string().optional().describe('The id of the Outbox request this patch answers.'),
        note: z.string().max(300).optional().describe('One line for the chat, e.g. what you went for.'),
      },
    },
    async ({ patch, url, answers, note }) => {
      let source = patch;
      if (!source && url) {
        const fetched = await fetchPatchFromUrl(url);
        if (!fetched.ok) return json({ ok: false, error: fetched.error });
        source = fetched.patch;
      }
      if (!source) return json({ ok: false, error: { type: 'nothing_to_load', message: 'Pass a patch or a url.' } });
      const { patch: safe, changes: clamped } = clampPatch(source);
      return json({ ...loadPatchIntoPlugin(safe, answers, note), ...(url ? { url } : {}), ...(clamped.length ? { clamped } : {}) });
    },
  );

  registerTool(
    'plugin_request_design',
    {
      title: 'Ask the plugin to design a sound',
      description:
        "Drops a design request in the plugin's Inbox; a running instance runs it through whichever designer " +
        'the player has chosen (database, their own key, or credits), exactly as if typed into the chat. Not ' +
        'for MCP mode, where you are the designer.',
      inputSchema: {
        request: z.string().min(1).describe('What the sound should be, in words.'),
        analysis_run: z
          .string()
          .optional()
          .describe(
            "The uuid of one of the player's Waveform Analyser runs (see list_analyses); the design is aimed " +
              "at that recording's measured fingerprint.",
          ),
      },
    },
    async ({ request, analysis_run }) => json(requestDesign(request, analysis_run)),
  );

  // James, 11 Sep 2026: "Can MCP affect theme? Should be yes". make_theme builds one; this puts
  // it (or a named one) on the running plugin through the same Inbox door.
  registerTool(
    'plugin_set_theme',
    {
      title: "Set the plugin's theme",
      description:
        "Changes the look of the running Box Of Synths instance through its Inbox: `id` picks a built-in " +
        '(moss, bor, ink, acid, dusk, paper) or an installed theme -- plugin_status lists every id under ' +
        'status.themes -- `theme` installs a whole theme JSON (build one with make_theme; it is written to ' +
        "the player's Themes folder and shown), and `appearance` flips dark / light / system. Give at least " +
        'one. The plugin saves the choice and says what changed in its status line.',
      inputSchema: {
        id: z.string().min(1).optional().describe('A theme id from plugin_status.status.themes.'),
        theme: z.record(z.unknown()).optional().describe("A complete theme JSON, as make_theme returns in its `theme` field (needs an `id` that is not a built-in's)."),
        appearance: z.enum(['dark', 'light', 'system']).optional().describe('DARK, LIGHT or SYSTEM (follow the desktop).'),
      },
    },
    async ({ id, theme, appearance }) => {
      if (!id && !theme && !appearance) return json({ ok: false, error: 'Give an id, a theme, or an appearance.' });
      return json(setPluginTheme(id, theme, appearance));
    },
  );

  // A drawn wave, sent to the running app. The app recreates it with its own matcher (no model, no
  // tokens), so this is free; plugin_use_draw_take switches to another of the takes it saved.
  registerTool(
    'plugin_draw_wave',
    {
      title: 'Send a drawn waveform to the plugin',
      description:
        "Sends a waveform to the running Box Of Synths instance and has it recreated as a sound. Give `samples` " +
        '(one cycle of the wave: 8 to 4096 numbers between -1 and 1; values outside are clamped) or `shape` ' +
        '(sine, saw, square, triangle or pulse) -- exactly one. It is free: the app uses its own matcher, no AI and no ' +
        'tokens, and answers in about a second. Every take is saved in the library and take 1 is put on the synth. ' +
        'Returns the takes: for each, its name, `how` it was made and `error_db` (how close it came to the drawing: ' +
        'lower is closer), plus the id. Use plugin_use_draw_take with that id to switch to another take. If the app ' +
        'is closed or busy it returns waiting: true and the same id still works once the app answers.',
      inputSchema: {
        samples: z.array(z.number()).optional().describe('One cycle of the wave, 8 to 4096 numbers from -1 to 1. Or `shape`.'),
        shape: z.enum(NAMED_SHAPES).optional().describe('A named shape instead of numbers: sine, saw, square, triangle or pulse (10% wide).'),
        takes: z.number().int().min(1).max(4).optional().describe('How many takes to make, 1 to 4 (default 4).'),
        words: z.string().max(300).optional().describe('Optional plain words about the sound, e.g. "hollow and woody".'),
      },
    },
    async ({ samples, shape, takes, words }) => {
      if ((samples ? 1 : 0) + (shape ? 1 : 0) !== 1) {
        return json({ ok: false, error: { type: 'samples_or_shape', message: 'Give exactly one of samples or shape.' } });
      }
      return json(await drawWave(samples ?? shapeToSamples(shape!), takes ?? 4, words));
    },
  );

  registerTool(
    'plugin_use_draw_take',
    {
      title: 'Use another take of a drawing',
      description:
        'Puts another take from an earlier plugin_draw_wave on the synth, as one undo step. Pass the `id` it ' +
        'returned and the take number (1 to 4).',
      inputSchema: {
        id: z.string().describe('The id plugin_draw_wave returned.'),
        take: z.number().int().min(1).max(4).describe('Which take to put on the synth.'),
      },
    },
    async ({ id, take }) => json(useDrawTake(id, take)),
  );

  return server;
}
