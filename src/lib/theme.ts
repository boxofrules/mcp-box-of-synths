// Ports bos::Theme (Source/Theme.h): the default colour set (the "moss" built-in,
// i.e. Theme's compiled struct defaults) and its hex handling. Theme::col() accepts
// "#RRGGBB" or "#AARRGGBB" and silently falls back to the default on anything else;
// Theme::toVar()'s hx() always writes 8-digit "#aarrggbb". make_theme keeps col()'s
// tolerant *parsing* shape but, being a validation tool, reports bad colours instead
// of swallowing them.
export const THEME_KEYS = [
  'ink', 'ink2', 'ink3', 'rule', 'bone', 'mute', 'accent', 'accent2', 'signal', 'amber', 'ok', 'bad',
] as const;
export type ThemeKey = (typeof THEME_KEYS)[number];

// The "moss" built-in is Theme's compiled struct default (Theme::builtIns()'s first
// entry is a bare `Theme moss;`), in #aarrggbb form exactly as toVar()/hx() would emit.
export const DEFAULT_THEME_COLORS: Record<ThemeKey, string> = {
  ink: '#ff0c1210',
  ink2: '#ff131b18',
  ink3: '#ff1b2622',
  rule: '#ff26332e',
  bone: '#ffede7da',
  mute: '#ff7e8f88',
  accent: '#ff5fd08a',
  accent2: '#ff2e9e63',
  signal: '#ff69afbf',
  amber: '#fff2a20c',
  ok: '#ff4fae5a',
  bad: '#ffe06b5a',
};

export interface ThemeInput {
  id?: string;
  name?: string;
  author?: string;
  colors?: Partial<Record<ThemeKey, string>>;
}

export interface BuiltTheme {
  theme: {
    id: string;
    name: string;
    author: string;
  } & Record<ThemeKey, string>;
  warnings: string[];
}

/** Accepts "RRGGBB", "#RRGGBB", "AARRGGBB" or "#AARRGGBB" (matching Theme::col()'s
 *  tolerance) and returns the canonical lowercase "#aarrggbb" form, or null if the
 *  string isn't valid hex of one of those two lengths. */
export function normalizeHexColor(input: string): string | null {
  const s = input.trim();
  let hex = s.startsWith('#') ? s.slice(1) : s;
  if (hex.length === 6) hex = 'ff' + hex;
  if (!/^[0-9a-fA-F]{8}$/.test(hex)) return null;
  return '#' + hex.toLowerCase();
}

/** Builds a complete, valid Box Of Synths theme JSON from a partial colour set,
 *  filling anything missing (or invalid) from the moss defaults. Never throws;
 *  invalid colours are reported in `warnings` and defaulted, so the result is
 *  always a theme the plugin's Theme::fromVar can load. */
export function makeTheme(input: ThemeInput): BuiltTheme {
  const warnings: string[] = [];
  const id = (input.id ?? '').trim() || 'custom';
  const name = (input.name ?? '').trim() || id.toUpperCase();
  const author = input.author ?? '';

  const colors = {} as Record<ThemeKey, string>;
  for (const key of THEME_KEYS) {
    const raw = input.colors?.[key];
    if (raw === undefined || raw === null || raw === '') {
      colors[key] = DEFAULT_THEME_COLORS[key];
      continue;
    }
    const normalized = normalizeHexColor(String(raw));
    if (normalized === null) {
      warnings.push(`"${key}": "${raw}" isn't a valid hex colour (want #rrggbb or #aarrggbb) -- used the default instead.`);
      colors[key] = DEFAULT_THEME_COLORS[key];
    } else {
      colors[key] = normalized;
    }
  }

  return { theme: { id, name, author, ...colors }, warnings };
}
