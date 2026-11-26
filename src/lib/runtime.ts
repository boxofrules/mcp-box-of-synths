// The facts about this machine that the capability descriptor reports but the core side
// must not go looking for itself: whether the render binary is present, where the preset
// library is, whether an instance of the plugin is open. Everything here is host-specific
// and lives on the thin side of the seam; the core is handed the answers.
import type { RuntimeFacts } from './capabilities.js';
import { binaryStatus } from './binary.js';
import { pluginStatus } from './plugin.js';
import { presetLibraryDir } from './paths.js';
import { licenceState } from './licence.js';
import { siteToken } from './site.js';

export async function runtimeFacts(): Promise<RuntimeFacts> {
  const binary = await binaryStatus();
  const plugin = pluginStatus();

  return {
    licence: licenceState(),
    // Whether a site token is configured -- NOT whether the site is reachable or the token is
    // still live. Deliberately no network call here (see capabilities.ts's RuntimeFacts note):
    // list_analyses is the tool that actually asks the site, and reports 401/unreachable there.
    analyses: { available: Boolean(siteToken()) },
    render: {
      available: binary.exists,
      binary: binary.path,
      configured_via: binary.configuredVia,
      ...(binary.exists
        ? {}
        : {
            reason:
              'BoSynTest not found or not executable. Set BOSYN_BINARY, or build it. ' +
              'render_patch is the only tool that needs it.',
          }),
    },
    presets: { library: presetLibraryDir() },
    plugin: {
      instance_open: plugin.running,
      inbox: plugin.inbox,
      outbox: plugin.outbox,
      ...(plugin.note ? { note: plugin.note } : {}),
    },
  };
}
