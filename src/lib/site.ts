// The Waveform Analyser bridge (James, 9 Sep 2026): Box Of Synths and the Waveform Analyser
// share one account and one token wallet. boxofsynths.com exposes `GET /api/v1/analyses`,
// authenticated with the same machine API key (`bos_...`) the plugin already writes into its
// settings file for the licence gate -- `bosyn_site_token` in licence.ts's readSettings(). This
// module reads that token and the site base URL and calls the endpoint. It never writes
// anything (same "never writes, only the plugin does" rule as licence.ts) and it does not
// itself decide activation -- that's still licenceState()/the gate in mcpServer.ts.
import { readSettings } from './licence.js';

const DEFAULT_SITE_URL = 'https://boxofsynths.com';
const REQUEST_TIMEOUT_MS = 10_000;

/** The site base URL: `BOSYN_SITE_URL` env override (tests, and James's own machine ahead of
 *  a real deployment), then the settings file's `bosyn_site_url`, then the public default. */
export function siteUrl(): string {
  return process.env.BOSYN_SITE_URL || readSettings().bosyn_site_url || DEFAULT_SITE_URL;
}

/** The machine's API key (`bos_...`) straight from the settings file. licenceState() only
 *  surfaces this same value when its own source is "settings" (see licence.ts); this reads it
 *  directly so list_analyses works regardless of which file licenceState() is currently
 *  preferring for the activation question. undefined on a fresh install, or before the plugin
 *  build lands. */
export function siteToken(): string | undefined {
  return readSettings().bosyn_site_token || undefined;
}

export interface AnalysisSummary {
  file?: string;
  duration_s?: number;
  centroid_hz?: number;
  rolloff_hz?: number;
  bandwidth_hz?: number;
  flatness?: number;
  bands_pct?: Record<string, number>;
  lufs?: number;
  crest_factor?: number;
  dynamic_range_db?: number;
  harmonic_ratio?: number;
  fundamental_hz?: number;
  inharmonicity?: number;
  zero_crossing_rate?: number;
  tempo_bpm?: number;
  [key: string]: unknown;
}

export interface AnalysisRun {
  uuid: string;
  type?: string;
  label?: string;
  file?: string;
  finished_at?: string;
  summary?: AnalysisSummary;
  [key: string]: unknown;
}

export interface ListAnalysesResult {
  ok: boolean;
  site?: string;
  analyses?: AnalysisRun[];
  error?: { type: string; message: string };
}

/** `GET {site}/api/v1/analyses`, `Authorization: Bearer <bosyn_site_token>`, a 10s timeout via
 *  AbortController. Never throws -- same house style as binary.ts's renderPatch(): no token, a
 *  401 (the site's `needs_link`), an unreachable site, a non-2xx response, an unparseable body,
 *  or a `{available: false}` body all come back as a clear structured `error`, not a crash. */
export async function listAnalyses(): Promise<ListAnalysesResult> {
  const token = siteToken();
  if (!token) {
    return {
      ok: false,
      error: {
        type: 'no_token',
        message:
          'No Box Of Synths / Waveform Analyser site token on this machine (bosyn_site_token is not set in ' +
          'the plugin settings file). Activate the plugin with a licence key first.',
      },
    };
  }

  const base = siteUrl();
  const url = `${base.replace(/\/+$/, '')}/api/v1/analyses`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  let res: Response;
  try {
    res = await fetch(url, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      signal: controller.signal,
    });
  } catch (err) {
    return {
      ok: false,
      error: {
        type: 'unreachable',
        message: `Could not reach ${url}: ${err instanceof Error ? err.message : String(err)}`,
      },
    };
  } finally {
    clearTimeout(timer);
  }

  if (res.status === 401) {
    return {
      ok: false,
      error: {
        type: 'needs_link',
        message: `${base} says this machine's key is not live (401, needs_link). Re-activate the plugin with a valid licence key.`,
      },
    };
  }

  if (!res.ok) {
    return {
      ok: false,
      error: { type: 'http_error', message: `${url} returned ${res.status} ${res.statusText}` },
    };
  }

  let body: unknown;
  try {
    body = await res.json();
  } catch (err) {
    return {
      ok: false,
      error: {
        type: 'unparseable_response',
        message: `Could not parse the response from ${url} as JSON: ${err instanceof Error ? err.message : String(err)}`,
      },
    };
  }

  if (!body || typeof body !== 'object') {
    return { ok: false, error: { type: 'unparseable_response', message: `Unexpected response shape from ${url}.` } };
  }
  const parsed = body as { available?: unknown; site?: unknown; analyses?: unknown };

  if (parsed.available === false) {
    return {
      ok: false,
      site: typeof parsed.site === 'string' ? parsed.site : base,
      error: {
        type: 'not_available',
        message: 'The Waveform Analyser reports no analyses are available for this account (available: false).',
      },
    };
  }

  return {
    ok: true,
    site: typeof parsed.site === 'string' ? parsed.site : base,
    analyses: Array.isArray(parsed.analyses) ? (parsed.analyses as AnalysisRun[]) : [],
  };
}

/** FROM URL (James, 14 Sep 2026): a preset PAGE on the site (boxofsynths.com/presets/<slug>) stands for its JSON
 *  endpoint /api/v1/presets/<slug>; a download link, the API itself or any other URL is fetched as typed. */
export function presetJsonUrl(typed: string): string {
  const raw = typed.trim();
  let u: URL;
  try { u = new URL(raw); } catch { return raw; }
  const path = u.pathname.replace(/^\/+/, '');
  if (path.startsWith('presets/') && !path.startsWith('presets/index') && !path.endsWith('/download') && !path.includes('api/')) {
    const slug = path.slice('presets/'.length).split('/')[0];
    if (slug) return `${u.protocol}//${u.host}/api/v1/presets/${slug}`;
  }
  return raw;
}

/** The site's preset endpoint wraps the recipe ({name, ..., patch}); a raw file is the recipe itself. */
export function unwrapPreset(body: unknown): unknown {
  if (body && typeof body === 'object' && !Array.isArray(body)) {
    const o = body as Record<string, unknown>;
    if (o.patch && typeof o.patch === 'object' && !('rows' in o) && !('schema' in o)) return o.patch;
  }
  return body;
}

export type FetchPatchResult = { ok: true; patch: Record<string, unknown>; url: string } | { ok: false; error: { type: string; message: string } };

/** Fetch a recipe from a URL for plugin_load_patch { url }. No token is sent: preset JSON is public. */
export async function fetchPatchFromUrl(typed: string): Promise<FetchPatchResult> {
  const url = presetJsonUrl(typed);
  if (!/^https?:\/\//i.test(url)) return { ok: false, error: { type: 'bad_url', message: `Not a URL: ${typed}` } };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  let res: Response;
  try {
    res = await fetch(url, { headers: { Accept: 'application/json' }, signal: controller.signal });
  } catch (err) {
    return { ok: false, error: { type: 'unreachable', message: `Could not reach ${url}: ${err instanceof Error ? err.message : String(err)}` } };
  } finally {
    clearTimeout(timer);
  }
  if (!res.ok) return { ok: false, error: { type: 'http', message: `${url} answered ${res.status}` } };
  let body: unknown;
  try { body = await res.json(); } catch { return { ok: false, error: { type: 'not_json', message: `${url} did not return JSON` } }; }
  const patch = unwrapPreset(body);
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return { ok: false, error: { type: 'no_patch', message: `${url} did not give a synth` } };
  return { ok: true, patch: patch as Record<string, unknown>, url };
}
