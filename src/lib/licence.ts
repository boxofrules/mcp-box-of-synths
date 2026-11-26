// Licence gate (James, 9 Sep 2026: "be sure to lock MCP if not activated"). Box Of Synths
// becomes a licensed plugin: the plugin (built separately, in inst-box-of-synths) writes its
// activation state into two places on the same machine --
//
//   1. `<library>/status.json`  (see plugin.ts's statusPath()) -- `"activated": true|false` and
//      `"state": "unlocked" | "trial" | "locked"`, alongside everything pluginStatus() already
//      reads (version, method, agent_mode, ...).
//   2. its own settings file, a JUCE PropertiesFile (plain XML: `<VALUE name="..." val="..."/>`
//      elements under `<PROPERTIES>`) -- `bosyn_licence_state` plus `bosyn_site_token`
//      (the machine's API key, `bos_...`), `bosyn_site_url`, `bosyn_licence_key`,
//      `bosyn_machine_name`, `bosyn_licence_ok_until` (epoch ms).
//
// This module never writes either file -- only the plugin does. It just answers one question,
// "is this machine activated right now", the same way runtime.ts answers "is the binary built":
// facts gathered on the thin side, handed to whoever needs them (the gate in mcpServer.ts, the
// descriptor in capabilities.ts). `status.json` is preferred when the plugin has actually
// written an `activated` flag into it -- that is the freshest signal, rewritten every time the
// plugin's own state changes -- and the settings file is the fallback for a machine where the
// plugin has written its settings but not yet touched status.json this session (or vice versa,
// an old status.json surviving after the settings file was updated -- see the precedence note
// on licenceState() below).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { statusPath } from './plugin.js';

export type LicenceState = 'unlocked' | 'trial' | 'locked' | 'unknown';

export interface LicenceInfo {
  state: LicenceState;
  /** unlocked or trial => true. locked or unknown => false -- an unrecognised state is treated
   *  as NOT activated, never as an accidental pass. */
  activated: boolean;
  source: 'status.json' | 'settings' | 'none';
  machine?: string;
  siteToken?: string;
}

// The plugin is plain Box Of Synths (v1, 11 Nov 2026). For two days of development builds it was
// named Box Of Synths Pro; a machine that only has that file falls back to it.
const SETTINGS_NAMES = ['Box of Synths', 'Box of Synths Pro'];

function settingsBase(): string {
  const home = os.homedir();
  if (process.platform === 'darwin') return path.join(home, 'Library', 'Application Support', 'Box of Rules');
  if (process.platform === 'win32') return path.join(process.env.APPDATA ?? path.join(home, 'AppData', 'Roaming'), 'Box of Rules');
  return path.join(home, '.config', 'Box of Rules');
}

/** The plugin's JUCE PropertiesFile path for this platform: the Pro file, or the file the build
 *  before the rename wrote when the Pro one does not exist yet. Overridable with
 *  `BOSYN_SETTINGS_FILE` for tests. */
export function settingsFile(): string {
  if (process.env.BOSYN_SETTINGS_FILE) return process.env.BOSYN_SETTINGS_FILE;

  const base = settingsBase();
  const candidates = SETTINGS_NAMES.map((name) => path.join(base, name, `${name}.settings`));
  return candidates.find((file) => fs.existsSync(file)) ?? candidates[0];
}

const XML_ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
function decodeXmlEntities(value: string): string {
  return value.replace(/&(amp|lt|gt|quot|apos);/g, (_, name: string) => XML_ENTITIES[name]);
}

/** Parses `<VALUE name="..." val="..."/>` pairs out of the JUCE PropertiesFile XML with a small
 *  regex -- no XML parser dependency, matching the rest of this repo's minimal-dependency
 *  philosophy (see CLAUDE.md), and this server only ever reads the file, never writes or
 *  round-trips it. Attribute order isn't assumed. A missing file (fresh install, or the plugin
 *  build hasn't landed yet) is tolerated and returns `{}`, not an error. */
export function readSettings(): Record<string, string> {
  let xml: string;
  try {
    xml = fs.readFileSync(settingsFile(), 'utf8');
  } catch {
    return {};
  }

  const out: Record<string, string> = {};
  const tagRe = /<VALUE\b([^>]*)\/>/g;
  let tag: RegExpExecArray | null;
  while ((tag = tagRe.exec(xml))) {
    const attrs = tag[1];
    const name = /\bname="([^"]*)"/.exec(attrs)?.[1];
    const val = /\bval="([^"]*)"/.exec(attrs)?.[1];
    if (name === undefined || val === undefined) continue;
    out[decodeXmlEntities(name)] = decodeXmlEntities(val);
  }
  return out;
}

function normalizeState(raw: unknown): LicenceState {
  return raw === 'unlocked' || raw === 'trial' || raw === 'locked' ? raw : 'unknown';
}

function readStatusJson(): Record<string, unknown> | null {
  try {
    const v = JSON.parse(fs.readFileSync(statusPath(), 'utf8'));
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** The activation state for THIS machine, right now. Precedence:
 *
 *  1. `BOSYN_LICENCE_STATE` env var -- a dev override for tests and for James's own machine
 *     before the plugin build lands. Any value other than "unlocked"/"trial"/"locked" is
 *     treated as "unknown" (not activated) rather than ignored, so a typo fails closed.
 *  2. `status.json`, when the plugin has actually written a boolean `activated` field into it
 *     -- the freshest signal, rewritten every time the plugin's own state changes (see
 *     plugin.ts's pluginStatus()).
 *  3. The settings file's `bosyn_licence_state`, when status.json hasn't got an `activated`
 *     field (older plugin build, or no instance has run since a fresh library).
 *  4. "unknown", not activated, when neither file says anything -- fails closed, never open. */
export function licenceState(): LicenceInfo {
  const override = process.env.BOSYN_LICENCE_STATE;
  if (override !== undefined) {
    const state = normalizeState(override);
    return { state, activated: state === 'unlocked' || state === 'trial', source: 'settings' };
  }

  const status = readStatusJson();
  if (status && typeof status.activated === 'boolean') {
    return { state: normalizeState(status.state), activated: status.activated, source: 'status.json' };
  }

  const settings = readSettings();
  const raw = settings.bosyn_licence_state;
  if (raw !== undefined) {
    const state = normalizeState(raw);
    return {
      state,
      activated: state === 'unlocked' || state === 'trial',
      source: 'settings',
      machine: settings.bosyn_machine_name || undefined,
      siteToken: settings.bosyn_site_token || undefined,
    };
  }

  return { state: 'unknown', activated: false, source: 'none' };
}
