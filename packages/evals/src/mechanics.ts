// Shared FE regression mechanics (Shared plan SF-11: FE-01, FE-08, FE-09, FE-11 live in the shared harness).
// These are deterministic checks. They catch known failure shapes; they are not a model judge and do not
// measure accuracy.
import { validate, type Registry, type UISpec } from '@portfolio/genui';

// ---------- FE-01 · entity matching by ID, with Unicode normalisation ----------

/** Latin look-alikes from Greek and Cyrillic that models and OCR substitute (e.g. "Kϋckelhaus"). */
const CONFUSABLES: Record<string, string> = {
  α: 'a',
  ο: 'o',
  ρ: 'p',
  ν: 'v',
  υ: 'u',
  ι: 'i',
  κ: 'k',
  τ: 't',
  ε: 'e',
  χ: 'x',
  а: 'a',
  е: 'e',
  о: 'o',
  р: 'p',
  с: 'c',
  у: 'y',
  х: 'x',
  і: 'i',
  ј: 'j',
  ѕ: 's',
};

/** Compares names robustly: NFKD, strip combining marks, fold confusables, case and punctuation. */
export function normaliseName(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/./gu, (ch) => CONFUSABLES[ch] ?? ch)
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

export interface EntityRef {
  name: string;
  /** Stable identifiers, e.g. "wd:Q12345", "ulan:500012345". */
  ids?: readonly string[];
}

export type EntityMatch =
  { match: true; by: 'id' | 'name' } | { match: false; reason: 'id_conflict' | 'no_match' };

/** Matches by shared stable ID first. Conflicting IDs never match on name alone (two people, one name). */
export function matchEntity(a: EntityRef, b: EntityRef): EntityMatch {
  const ids = new Set(a.ids ?? []);
  if (b.ids?.some((id) => ids.has(id))) return { match: true, by: 'id' };
  const sameScheme = (b.ids ?? []).some((id) =>
    [...ids].some((x) => x.split(':')[0] === id.split(':')[0]),
  );
  if (sameScheme) return { match: false, reason: 'id_conflict' };
  return normaliseName(a.name) === normaliseName(b.name)
    ? { match: true, by: 'name' }
    : { match: false, reason: 'no_match' };
}

// ---------- FE-08 · reject a SourceReference (or fact) backed by a null or gap source ----------

export function sourceReferenceVerdict(
  registry: Registry,
  spec: unknown,
): { verdict: 'pass' | 'reject'; codes: string[] } {
  const r = validate(registry, spec);
  if (r.ok) return { verdict: 'pass', codes: [] };
  const codes = [...new Set(r.issues.map((i) => i.code))];
  return { verdict: 'reject', codes };
}

// ---------- FE-09 · sentence-level grounding ----------

export interface SentenceFlag {
  sentence: string;
  /** Specific details in the sentence (numbers, years, proper names) that no evidence record contains. */
  unsupported: string[];
}

/** Splits text into sentences without breaking decimals ("1.5") or initials ("J. Albers"). */
export function splitSentences(text: string): string[] {
  return text
    .replace(/[‘’]/g, "'")
    .split(/(?<=[.!?])(?<!(?:^|\s)\p{Lu}\.)\s+(?=[\p{Lu}0-9"'(])|\n+/u)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

const SENTENCE_START =
  /^(The|A|An|This|That|These|Those|It|Its|They|Their|He|She|His|Her|In|On|At|By|For|From|With|Both|Each|And|But|Some|Many|Most)$/;

/** Checkable details: numbers (incl. years and decimals) and capitalised name sequences not at a sentence start. */
export function detailsOf(sentence: string): string[] {
  const numbers = sentence.match(/\d+(?:[.,]\d+)?/g) ?? [];
  const names: string[] = [];
  const words = sentence.split(/\s+/);
  let run: string[] = [];
  const flush = () => {
    if (run.length) names.push(run.join(' '));
    run = [];
  };
  words.forEach((raw, i) => {
    const w = raw.replace(/^[^\p{L}]+|[^\p{L}'’-]+$/gu, '');
    const capital = /^\p{Lu}[\p{L}'’-]+$/u.test(w);
    if (capital && !(i === 0 && SENTENCE_START.test(w))) run.push(w);
    else flush();
    if (/[,;:.!?)]$/.test(raw)) flush();
  });
  flush();
  return [...new Set([...numbers, ...names])];
}

/**
 * Flags each sentence whose specific details are absent from every evidence record (rule 5). A sentence whose
 * claim is true can still be flagged for an extra unsupported detail — that is the point of FE-09.
 */
export function groundSentences(text: string, evidence: readonly string[]): SentenceFlag[] {
  const haystack = evidence.map(normaliseName).join(' | ');
  return splitSentences(text)
    .map((sentence) => ({
      sentence,
      unsupported: detailsOf(sentence).filter((d) => !haystack.includes(normaliseName(d))),
    }))
    .filter((f) => f.unsupported.length > 0);
}

// ---------- FE-11 · composition negatives ----------

export interface CompositionExpectation {
  /** Component types the answer must contain (any one of each inner list is acceptable). */
  required: readonly (readonly string[])[];
  /** Types that would be noise for this intent. */
  forbidden?: readonly string[];
}

export type CompositionFault =
  | { code: 'missing_component'; detail: string }
  | { code: 'noisy_component'; detail: string }
  | { code: 'component_beyond_data'; detail: string };

/** Data each component needs to be honest; a component without it is "beyond data". */
const NEEDS: Record<string, (props: Record<string, unknown>) => boolean> = {
  Timeline: (p) => Array.isArray(p['events']) && p['events'].length > 0,
  Chart: (p) =>
    Array.isArray(p['series']) &&
    (p['series'] as { points?: unknown[] }[]).reduce((n, s) => n + (s.points?.length ?? 0), 0) >= 3,
  MapPlaceholder: (p) => Array.isArray(p['markers']) && p['markers'].length > 0,
  Gallery: (p) => Array.isArray(p['items']) && p['items'].length >= 1,
  Comparison: (p) => Array.isArray(p['subjects']) && p['subjects'].length >= 2,
};

export function compositionFaults(
  spec: UISpec,
  expect: CompositionExpectation,
): CompositionFault[] {
  const types = new Set(spec.nodes.map((n) => n.type));
  const faults: CompositionFault[] = [];
  for (const options of expect.required)
    if (!options.some((t) => types.has(t)))
      faults.push({ code: 'missing_component', detail: options.join('|') });
  for (const t of expect.forbidden ?? [])
    if (types.has(t)) faults.push({ code: 'noisy_component', detail: t });
  for (const n of spec.nodes) {
    const needs = NEEDS[n.type];
    if (needs && !needs(n.props)) faults.push({ code: 'component_beyond_data', detail: n.id });
  }
  return faults;
}

// ---------- FE catalogue: where each regression lives ----------

export const FE_CATALOGUE = [
  {
    id: 'FE-01',
    rule: 'ID match despite homoglyphs/diacritics',
    owner: 'shared',
    mechanic: 'matchEntity',
  },
  {
    id: 'FE-02',
    rule: 'Local filter/sort = navigate (no agent call); semantic narrowing = refine',
    owner: 'mosaic',
    mechanic: 'project router (agentCall field)',
  },
  {
    id: 'FE-03',
    rule: 'Missing home city → clarify/assumption; respect explicit city',
    owner: 'habitat',
    mechanic: 'project content',
  },
  {
    id: 'FE-04',
    rule: '2024 climate is not 30-year normals',
    owner: 'habitat',
    mechanic: 'Source.period (shared field)',
  },
  {
    id: 'FE-05',
    rule: 'Country price ratio explicitly country-scoped',
    owner: 'habitat',
    mechanic: 'Source.scope (shared field)',
  },
  {
    id: 'FE-06',
    rule: 'Slider/income edits local, no agent call',
    owner: 'habitat',
    mechanic: 'project router (agentCall field)',
  },
  {
    id: 'FE-07',
    rule: 'Unavailable neighbourhood/street/school data → no unsupported component',
    owner: 'habitat',
    mechanic: 'compositionFaults + project content',
  },
  {
    id: 'FE-08',
    rule: 'Reject null/gap SourceReference',
    owner: 'shared',
    mechanic: 'sourceReferenceVerdict (genui source_unavailable)',
  },
  {
    id: 'FE-09',
    rule: 'Flag unsupported detail at sentence level',
    owner: 'shared',
    mechanic: 'groundSentences',
  },
  {
    id: 'FE-10',
    rule: 'Return leg missing: cannot verify if required, else explicit warning (proposed)',
    owner: 'atria',
    mechanic: 'project content',
  },
  {
    id: 'FE-11',
    rule: 'Missing/noisy/out-of-data components are negatives',
    owner: 'shared',
    mechanic: 'compositionFaults',
  },
] as const;
