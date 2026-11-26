// Loads the bundled knowledge base (data/synths.json, plus data/charts.json and
// data/genres.json when present, all synced from inst-box-of-synths/knowledge by
// scripts/sync-knowledge.mjs) and ranks entries by token overlap -- the same idea as
// bos_synth::KnowledgeBase::excerpt() in Source/SynthPrompt.h, generalised from its
// arrays to all five (synths, iconic, fx, drum_machines, genres) as search_knowledge requires.
// The charts records (fifty years of singles, one record per distinct synth part) join
// the iconic array; the genre archetypes ("big long dubstep growl") are their own kind.
import { existsSync, readFileSync } from 'node:fs';
import { ALBUMS_JSON_PATH, ARTISTS_JSON_PATH, CHARTS_JSON_PATH, DX7_JSON_PATH, GENRES_JSON_PATH, GLOSSARY_JSON_PATH, KNOWLEDGE_JSON_PATH, MARKETS_JSON_PATH } from './paths.js';

export type KnowledgeKind = 'synths' | 'iconic' | 'fx' | 'drum_machines' | 'genres' | 'glossary';
export const KNOWLEDGE_KINDS: KnowledgeKind[] = ['synths', 'iconic', 'fx', 'drum_machines', 'genres', 'glossary'];

export interface KnowledgeBase {
  synths: unknown[];
  iconic: unknown[];
  fx: unknown[];
  drum_machines: unknown[];
  genres: unknown[];
  glossary: unknown[];
  source: string;
}

let cached: KnowledgeBase | undefined;

function readOptional(file: string): Record<string, unknown> {
  if (!existsSync(file)) return {};
  try {
    const v = JSON.parse(readFileSync(file, 'utf8'));
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export function loadKnowledgeBase(): KnowledgeBase {
  if (!cached) {
    // the knowledge base ships with the app, not this repository: missing means empty, never a crash
    const raw = readOptional(KNOWLEDGE_JSON_PATH) as Record<string, any>;
    const genres = readOptional(GENRES_JSON_PATH);
    const glossary = readOptional(GLOSSARY_JSON_PATH);
    const dx7 = readOptional(DX7_JSON_PATH);
    const iconic: unknown[] = Array.isArray(raw.iconic) ? [...raw.iconic] : [];
    const seen = new Set(iconic.map((e) => String((e as { id?: unknown })?.id ?? '')));
    // charts.json ships inside the plugin; albums.json and markets.json are packs. All three join here.
    for (const file of [CHARTS_JSON_PATH, ALBUMS_JSON_PATH, MARKETS_JSON_PATH, ARTISTS_JSON_PATH]) {
      const wide = readOptional(file);
      for (const e of Array.isArray(wide.iconic) ? (wide.iconic as unknown[]) : []) {
        const id = String((e as { id?: unknown })?.id ?? '');
        if (id !== '' && seen.has(id)) continue;
        seen.add(id);
        iconic.push(e);
      }
    }
    cached = {
      synths: Array.isArray(raw.synths) ? raw.synths : [],
      iconic,
      fx: Array.isArray(raw.fx) ? raw.fx : [],
      drum_machines: Array.isArray(raw.drum_machines) ? raw.drum_machines : [],
      genres: Array.isArray(genres.genres) ? (genres.genres as unknown[]) : [],
      glossary: [...(Array.isArray(glossary.glossary) ? (glossary.glossary as unknown[]) : []), ...(Array.isArray(dx7.glossary) ? (dx7.glossary as unknown[]) : [])],
      source: typeof raw.source === 'string' ? raw.source : existsSync(KNOWLEDGE_JSON_PATH) ? '' : 'not installed: the knowledge base ships with the Box Of Synths app (set BOSYN_DATA_DIR to its data folder)',
    };
  }
  return cached;
}

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[\s,.;:/()\-'"]+/)
    .filter((t) => t.length > 0);
}

export interface SearchResult {
  kind: KnowledgeKind;
  score: number;
  entry: unknown;
}

/** Token-overlap ranking, ported from KnowledgeBase::excerpt(): every query token
 *  longer than 2 chars that appears as a substring of the entry's lowercased JSON
 *  text scores one point. Plain containment, not the fuzzy identity-gated matching
 *  OfflineDesigner uses internally for iconic-patch selection (designer.ts). */
export function searchKnowledge(
  query: string,
  opts: { kind?: KnowledgeKind; limit?: number } = {},
): SearchResult[] {
  const kb = loadKnowledgeBase();
  const tokens = tokenize(query).filter((t) => t.length > 2);
  const limit = Math.max(1, Math.min(50, opts.limit ?? 8));
  const kinds: KnowledgeKind[] = opts.kind ? [opts.kind] : KNOWLEDGE_KINDS;

  const scored: SearchResult[] = [];
  for (const kind of kinds) {
    for (const entry of kb[kind]) {
      const hay = JSON.stringify(entry).toLowerCase();
      let score = 0;
      for (const t of tokens) if (hay.includes(t)) score++;
      if (score > 0) scored.push({ kind, score, entry });
    }
  }
  scored.sort((a, b) => b.score - a.score); // stable sort: ties keep kb order
  return scored.slice(0, limit);
}
