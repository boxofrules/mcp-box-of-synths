// The capability descriptor and the contract handshake.
//
// Why this exists: the MCP server deliberately has no model of its own. Whatever connects
// to it -- Claude Desktop, Claude Code, Cursor -- brings the model, and that model writes
// the recipe itself. For it to do that without guessing, it needs one call that says what
// this build accepts: the vocabulary (every enum in the contract), the hard limits, the
// size of the parameter registry and knowledge base, and which of the optional capabilities
// (auditioning, the running-plugin bridge) are actually available on this machine right now.
// That is get_capabilities. contract_version is the small, cheap handshake underneath it,
// so a client can check it speaks the same schema before it sends anything.
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { REPO_ROOT } from './paths.js';
import {
  SCHEMA_VERSION,
  GRANULAR_SCHEMA_VERSION,
  LFO_COUNT,
  FILTER2_TYPE_NAMES,
  FILTER2_ROUTING_NAMES,
  PITCH_ENV_DEST_NAMES,
  WIDTH_MODE_NAMES,
  VOWEL_NAMES,
  LFO_SYNC_NAMES,
  FAMILIES,
  WAVE_NAMES,
  LFO_SHAPE_NAMES,
  LFO_DEST_NAMES,
  FILTER_TYPE_NAMES,
  SUB_WAVE_NAMES,
  IR_SOURCES,
  CONTROL_TARGETS,
  LINK_SOURCES,
  LINK_TARGETS,
  SLOT_KINDS,
  FX_REFS,
  defaultModules,
} from './recipe.js';
import { allParams, paramGroups } from './params.js';
import { KNOWLEDGE_KINDS, loadKnowledgeBase } from './knowledge.js';
import { THEME_KEYS } from './theme.js';
import type { LicenceInfo } from './licence.js';

export const SERVER_NAME = 'box-of-synths-mcp';

/** The oldest recipe schema this server can still READ. parsePatch defaults a missing
 *  `schema` to 1 and still accepts the schema-1 slot spelling ("param"), so 1 is honest.
 *  Writing is always at SCHEMA_VERSION -- see the recipe.ts header note. */
export const MIN_SCHEMA_VERSION = 1;

let cachedVersion: string | undefined;

/** package.json is the single source of the server version, so it can't drift from the
 *  published artefact the way a second hard-coded string would. */
export function serverVersion(): string {
  if (cachedVersion === undefined) {
    let v = '0.0.0';
    // the self-contained program has no package.json beside it: its build writes the version in
    if (typeof process.env.BOSYN_MCP_VERSION === 'string' && process.env.BOSYN_MCP_VERSION !== '') {
      cachedVersion = process.env.BOSYN_MCP_VERSION;
      return cachedVersion;
    }
    try {
      const pkg = JSON.parse(readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8'));
      if (typeof pkg.version === 'string') v = pkg.version;
    } catch {
      /* keep the fallback: a missing package.json must not stop the server starting */
    }
    cachedVersion = v;
  }
  return cachedVersion;
}

export interface ContractReport {
  name: string;
  server: string;
  /** The schema version this server STAMPS on every patch it writes. */
  schema: number;
  /** The oldest schema it will still read. */
  min_schema: number;
  client?: number;
  compatible?: boolean;
  action?: 'ok' | 'upgrade_client' | 'upgrade_server';
  message?: string;
}

/** The handshake. Called with no argument it just states the contract. Called with the
 *  highest schema the caller understands, it says plainly whether the two can interoperate
 *  -- so a mismatch fails here, with a sentence explaining it, instead of downstream as a
 *  pile of validation errors on a patch nobody can read. */
export function contractVersion(client?: number): ContractReport {
  const base: ContractReport = {
    name: SERVER_NAME,
    server: serverVersion(),
    schema: SCHEMA_VERSION,
    min_schema: MIN_SCHEMA_VERSION,
  };
  if (client === undefined) return base;

  if (!Number.isFinite(client) || !Number.isInteger(client) || client < 1) {
    return {
      ...base,
      client,
      compatible: false,
      action: 'upgrade_client',
      message: `"${client}" is not a schema version. Pass the highest integer recipe schema you understand, e.g. ${SCHEMA_VERSION}.`,
    };
  }

  if (client > SCHEMA_VERSION) {
    return {
      ...base,
      client,
      compatible: false,
      action: 'upgrade_server',
      message:
        `You speak recipe schema ${client}; this server only writes and validates up to ${SCHEMA_VERSION}. ` +
        'Update Box Of Synths (the server ships with the app) before sending schema ' +
        `${client} recipes -- they would be rejected by validate_patch here, or silently down-converted, and neither is what you want.`,
    };
  }

  if (client < MIN_SCHEMA_VERSION) {
    return {
      ...base,
      client,
      compatible: false,
      action: 'upgrade_client',
      message: `Schema ${client} predates anything this server reads (oldest is ${MIN_SCHEMA_VERSION}).`,
    };
  }

  if (client < SCHEMA_VERSION) {
    return {
      ...base,
      client,
      compatible: true,
      action: 'ok',
      message:
        `This server stamps schema ${SCHEMA_VERSION}, you read schema ${client}. That is still safe: patches are ` +
        'written with the older spellings kept alongside the current ones (a schema-1 reader finds its "param" ' +
        'slots), so you will load them. Fields added after your schema will be present and ignored by you.',
    };
  }

  return { ...base, client, compatible: true, action: 'ok', message: 'Exact match.' };
}

/** The facts about THIS machine that the descriptor reports but cannot know on its own:
 *  whether the render binary is there, where the preset library is, whether an instance of
 *  the plugin is open. They are passed in rather than looked up, so this module depends on
 *  nothing outside the contract it describes -- the boundary the whole core side is kept on. */
export interface RuntimeFacts {
  render: { available: boolean; binary: string; configured_via?: string; reason?: string };
  presets: { library: string };
  plugin: { instance_open: boolean; inbox: string; outbox: string; note?: string };
  /** James, 9 Sep 2026: "be sure to lock MCP if not activated" -- so a connecting agent can see
   *  why it is locked (or that it isn't) in the same call it uses to learn everything else. */
  licence: LicenceInfo;
  /** James, 9 Sep 2026: whether a Waveform Analyser / Box Of Synths site token is configured on
   *  this machine -- i.e. whether list_analyses has anything to try. Just whether the token is
   *  present, not whether it's live: that needs a network call, which get_capabilities never
   *  makes (list_analyses is the tool that actually asks the site). */
  analyses: { available: boolean };
}

export interface Capabilities {
  server: Record<string, unknown>;
  contract: ContractReport;
  vocabulary: Record<string, readonly string[]>;
  limits: Record<string, unknown>;
  params: Record<string, unknown>;
  knowledge: Record<string, unknown>;
  features: Record<string, unknown>;
  licence: LicenceInfo;
  workflow: string[];
}

export function buildCapabilities(runtime: RuntimeFacts): Capabilities {
  const kb = loadKnowledgeBase();
  const counts: Record<string, number> = {};
  for (const kind of KNOWLEDGE_KINDS) counts[kind] = kb[kind].length;

  return {
    server: {
      name: SERVER_NAME,
      version: serverVersion(),
      transports: ['stdio', 'streamable-http'],
      inference: 'none',
      note:
        'This server never calls a model. It exposes the database, the contract and the ' +
        'write paths; you are the model that designs the patch.',
    },

    contract: contractVersion(),

    // Every closed vocabulary in the recipe contract, so a caller never has to guess a
    // spelling or discover one from a validation error.
    vocabulary: {
      families: FAMILIES,
      waves: WAVE_NAMES,
      lfo_shapes: LFO_SHAPE_NAMES,
      lfo_dests: LFO_DEST_NAMES,
      lfo_syncs: LFO_SYNC_NAMES,
      filter_types: FILTER_TYPE_NAMES,
      filter2_types: FILTER2_TYPE_NAMES,
      filter2_routings: FILTER2_ROUTING_NAMES,
      pitch_env_dests: PITCH_ENV_DEST_NAMES,
      width_modes: WIDTH_MODE_NAMES,
      vowels: VOWEL_NAMES,
      sub_waves: SUB_WAVE_NAMES,
      ir_sources: IR_SOURCES,
      control_targets: CONTROL_TARGETS,
      link_sources: LINK_SOURCES,
      link_targets: LINK_TARGETS,
      slot_kinds: SLOT_KINDS,
      fx_refs: FX_REFS,
      modules: Object.keys(defaultModules()),
      theme_keys: THEME_KEYS,
      knowledge_kinds: KNOWLEDGE_KINDS,
    },

    // The counts the validator enforces. Numeric per-parameter ranges are not repeated
    // here -- there are well over a hundred and list_params/get_schema carry them properly.
    limits: {
      oscs: { min: 1, max: 3 },
      lfos: { min: 0, max: LFO_COUNT },
      harmonics_per_osc: { max: 16 },
      schema_versions: { current: SCHEMA_VERSION, granular: GRANULAR_SCHEMA_VERSION },
      note: 'Per-parameter numeric ranges come from list_params (or get_schema, which folds them into JSON Schema).',
    },

    params: { count: allParams().length, groups: paramGroups() },

    knowledge: { counts, total: Object.values(counts).reduce((a, b) => a + b, 0), source: kb.source },

    features: {
      // Design and validation are always available: they are pure ports, no binary needed.
      design: true,
      validate: true,
      presets: { available: true, library: runtime.presets.library },
      // Auditioning shells out to the built console tool, which only exists on a machine
      // where it has been built.
      render: runtime.render,
      // The bridge is files on disk, so the tools work whether or not an instance is open;
      // what changes is whether anything picks the files up.
      plugin_bridge: { available: true, ...runtime.plugin },
      // Whether list_analyses has a site token to try. See RuntimeFacts.analyses' doc comment --
      // this is configuration, not liveness; a live-but-401 token still shows available: true.
      analyses: runtime.analyses,
    },

    // Why every tool outside get_capabilities/contract_version/plugin_status/list_params/
    // get_schema is locked or open on this machine right now. `unknown` counts as NOT
    // activated -- see licence.ts's licenceState().
    licence: runtime.licence,

    workflow: [
      'Understand the request: resolve_identity tells you which record and which synth the ' +
        'database matched, and why. search_knowledge is the free-text way in when you want more than the top match.',
      'Get the shape: get_schema returns JSON Schema for a whole patch; list_params returns the ' +
        `${allParams().length} addressable parameters with their ranges.`,
      'Write the patch yourself, or call design_patch to start from the rule-based designer and edit its output.',
      'Fix it up: clamp_patch returns the canonical form with every addressable parameter pulled into range, ' +
        'naming what it changed and what it could not repair. validate_patch is the strict gate -- it rejects ' +
        'rather than repairs.',
      'Hear it: render_patch auditions the patch offline and returns peak/RMS measurements (needs the binary).',
      'Deliver it: save_preset writes it to the library, plugin_load_patch pushes it into a running instance. ' +
        'If the player is driving from inside the plugin (METHOD = MCP), poll plugin_read_requests and answer ' +
        'each one with plugin_load_patch { answers: <request id> }.',
    ],
  };
}
