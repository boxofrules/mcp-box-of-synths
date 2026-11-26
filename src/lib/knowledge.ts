// Loads the knowledge base and ranks entries by token overlap -- the same idea as
// bos_synth::KnowledgeBase::excerpt() in Source/SynthPrompt.h, generalised from its
// arrays to all six kinds (synths, iconic, fx, drum_machines, genres, glossary).
//
// Every *.json and *.jsonl in each knowledge folder joins, read the way the app reads its own
// Database folder (KnowledgeBase::mergeFile in Source/SynthPrompt.h), so BOSYN_DATA_DIR can
// point at the installer's data/ folder or straight at the app's Database folder:
//   - a whole knowledge file, {synths:[], iconic:[], genres:[], glossary:[] ...};
//   - a pack downloaded from the site, {entries:[{ref_id, kind, payload}]} (payload may be a
//     JSON string), routed by kind;
//   - a bare array, or a .jsonl with one record a line, routed by the file name's table part
//     ("mine.iconic.jsonl"), else by the record's own shape.
// Catalog rows, learned designs and translations are app-only tables and are skipped here.
// A record whose id was already seen is not added twice, so overlapping folders are safe.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { KB_DIRS } from './paths.js';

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

type Rec = Record<string, unknown>;

let cached: KnowledgeBase | undefined;

const isRec = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);
const has = (r: Rec, k: string): boolean => Object.prototype.hasOwnProperty.call(r, k);

/** A pack entry's kind, or a file name's table part, as one of our kinds; undefined for the
 *  app-only tables (catalog, learned, translations); null when it names nothing we know. */
function kindFromWord(word: string): KnowledgeKind | undefined | null {
  switch (word) {
    case 'synth': case 'synths': return 'synths';
    case 'iconic': return 'iconic';
    case 'fx': return 'fx';
    case 'drum_machine': case 'drum_machines': return 'drum_machines';
    case 'genre': case 'genres': return 'genres';
    case 'glossary': case 'term': return 'glossary';
    case 'catalog': case 'learned': case 'translations': return undefined;
    default: return null;
  }
}

const isCatalog = (r: Rec): boolean => String(r.id ?? '').startsWith('catalog-') || r.confidence === 'catalog';

/** The record's own shape, in the app's order (tableFor in KnowledgeBase::mergeFile). */
function kindFromShape(r: Rec): KnowledgeKind | undefined {
  if (has(r, 'term') && has(r, 'kind')) return 'glossary';
  if (has(r, 'en') && !has(r, 'patch')) return undefined; // translations
  if (has(r, 'request') && has(r, 'patch')) return undefined; // learned
  if (has(r, 'keywords') && has(r, 'genre')) return 'genres';
  if (has(r, 'artist') || has(r, 'song')) return 'iconic';
  if (has(r, 'voices')) return 'drum_machines';
  if (has(r, 'params') && has(r, 'kind')) return 'fx';
  if (isCatalog(r)) return undefined;
  return 'synths';
}

function kindForFile(fileStem: string, r: Rec): KnowledgeKind | undefined {
  for (const part of fileStem.split('.')) {
    const k = kindFromWord(part);
    if (k !== null) return k;
  }
  return kindFromShape(r);
}

function emptyKb(): KnowledgeBase {
  return { synths: [], iconic: [], fx: [], drum_machines: [], genres: [], glossary: [], source: '' };
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** Reads every knowledge file in `dirs` (missing folders and unreadable files are skipped, never a crash). */
export function loadKnowledgeFrom(dirs: readonly string[]): KnowledgeBase {
  const kb = emptyKb();
  const seen: Record<KnowledgeKind, Set<string>> = {
    synths: new Set(), iconic: new Set(), fx: new Set(), drum_machines: new Set(), genres: new Set(), glossary: new Set(),
  };
  let files = 0;

  const add = (kind: KnowledgeKind | undefined, rec: unknown): void => {
    if (!kind || !isRec(rec)) return;
    const id = String(rec.id ?? '');
    if (id !== '') {
      if (seen[kind].has(id)) return;
      seen[kind].add(id);
    }
    kb[kind].push(rec);
  };

  const mergeFile = (file: string): void => {
    const stem = path.basename(file).replace(/\.jsonl?$/, '');
    let text: string;
    try {
      text = readFileSync(file, 'utf8');
    } catch {
      return;
    }
    files++;
    if (file.endsWith('.jsonl')) {
      for (const line of text.split(/\r?\n/)) {
        const rec = parseJson(line);
        if (isRec(rec)) add(kindForFile(stem, rec), rec);
      }
      return;
    }
    const v = parseJson(text);
    if (isRec(v) && Array.isArray(v.entries)) {
      // a pack downloaded from the site
      for (const e of v.entries) {
        if (!isRec(e)) continue;
        let rec = e.payload;
        if (typeof rec === 'string') rec = parseJson(rec);
        if (!isRec(rec)) continue;
        const named = kindFromWord(String(e.kind ?? ''));
        if (named === undefined) continue;
        if (named === 'iconic') add('iconic', rec);
        else if (isCatalog(rec)) continue;
        else add(named ?? kindFromShape(rec), rec);
      }
      return;
    }
    if (isRec(v) && KNOWLEDGE_KINDS.some((k) => Array.isArray(v[k]))) {
      for (const k of KNOWLEDGE_KINDS) for (const r of Array.isArray(v[k]) ? (v[k] as unknown[]) : []) add(k, r);
      if (kb.source === '' && typeof v.source === 'string') kb.source = v.source;
      return;
    }
    if (Array.isArray(v)) {
      for (const r of v) if (isRec(r)) add(kindForFile(stem, r), r);
      return;
    }
    if (isRec(v) && !has(v, 'about') && !has(v, 'generated_at')) add(kindForFile(stem, v), v);
  };

  for (const dir of dirs) {
    let names: string[];
    try {
      if (!statSync(dir).isDirectory()) continue;
      names = readdirSync(dir);
    } catch {
      continue;
    }
    // synths.json first (it carries the source line and the hand-measured records), then the rest
    // by name; the server's own generated registry files are not knowledge.
    const wanted = names
      .filter((n) => /\.jsonl?$/.test(n) && !n.endsWith('.generated.json') && !n.startsWith('.'))
      .sort((a, b) => (a === 'synths.json' ? -1 : b === 'synths.json' ? 1 : a.localeCompare(b)));
    for (const n of wanted) mergeFile(path.join(dir, n));
  }

  if (files === 0 || KNOWLEDGE_KINDS.every((k) => kb[k].length === 0)) {
    kb.source = dirs.some((d) => existsSync(d))
      ? `no knowledge records found in ${dirs.join(', ')}: point BOSYN_DATA_DIR at the Box Of Synths data or Database folder`
      : 'not installed: the knowledge base ships with the Box Of Synths app (set BOSYN_DATA_DIR to its data or Database folder)';
  }
  return kb;
}

export function loadKnowledgeBase(): KnowledgeBase {
  if (!cached) cached = loadKnowledgeFrom(KB_DIRS);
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
