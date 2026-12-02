// Mosaic routing, composition and session state for the Phase 4 harness (SIE-149).
// route() and compose() are DETERMINISTIC STAND-INS for the model's routing decision and UISpec composition.
// They let the whole pipeline run at $0 and define what a live model's output is checked against. They are not
// a claim about model quality. Intent definitions follow PRD v2 §E (registry v2).
import { MODELS } from '@portfolio/ai-core';
import type { DemoKeyInput } from '@portfolio/ai-core';
import type { Source, UIAction, UINode, UISpec } from '@portfolio/genui';
import {
  documentedLinks,
  FACTS,
  findEntities,
  getEntity,
  relationsFor,
  toSource,
  worksFor,
  type Entity,
  type Relation,
  type Work,
} from './domain.js';

export const PROMPT_VERSION = 'mosaic-compose-v0';

export type Intent =
  | 'discover'
  | 'understand'
  | 'compare'
  | 'connect'
  | 'curate'
  | 'refine'
  | 'investigate'
  | 'navigate'
  | 'ambiguous'
  | 'unsupported';

export type LocalOp = 'sort-date' | 'with-images' | 'back' | 'reset';

export interface Route {
  intent: Intent;
  /** Rule 3 (scored separately): whether this needs an agent call at all. Local operations never do (FE-02). */
  agentCall: boolean;
  entities: string[];
  op?: LocalOp;
}

/** Session state contract (PRD PC-07): what follow-ups resolve against. */
export interface MosaicState {
  focus: string | null;
  selection: string[];
  theme: string | null;
  lastClaims: string[];
}

export const INITIAL_STATE: MosaicState = {
  focus: null,
  selection: [],
  theme: null,
  lastClaims: [],
};

const has = (m: string, re: RegExp) => re.test(m.toLowerCase());

/** Names mentioned in the message, resolved through the FE-01 matcher. Multiple hits for one name = ambiguous. */
function mentioned(message: string): { ids: string[]; ambiguous: Entity[] | null } {
  const words = message
    .replace(/[?.!,]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  const ids = new Set<string>();
  for (let n = 3; n >= 1; n--)
    for (let i = 0; i + n <= words.length; i++) {
      const phrase = words.slice(i, i + n).join(' ');
      if (phrase.length < 4) continue;
      const hits = findEntities(phrase);
      if (hits.length > 1 && n === 1 && hits.every((h) => h.kind === 'person'))
        return { ids: [], ambiguous: hits };
      if (hits.length === 1) ids.add((hits[0] as Entity).id);
    }
  if (/japanese/i.test(message)) ids.add('japanese-furniture');
  if (/\byanagi\b/i.test(message)) ids.add('sori-yanagi');
  return { ids: [...ids], ambiguous: null };
}

export function route(message: string, state: MosaicState): Route {
  const m = message.trim();
  if (has(m, /\b(book|ticket|buy|weather|forecast|generate a new|design me|legal advice)\b/))
    return { intent: 'unsupported', agentCall: false, entities: [] };
  if (has(m, /\bsort\b.*\b(date|year|oldest)\b/))
    return { intent: 'navigate', agentCall: false, entities: [], op: 'sort-date' };
  if (has(m, /only (show )?(works )?(with|that have) images/))
    return { intent: 'navigate', agentCall: false, entities: [], op: 'with-images' };
  if (has(m, /^back$/)) return { intent: 'navigate', agentCall: false, entities: [], op: 'back' };
  if (has(m, /^(reset|start over)$/))
    return { intent: 'navigate', agentCall: false, entities: [], op: 'reset' };
  if (has(m, /where did (that|this) come from|\bsources?\b/))
    return { intent: 'investigate', agentCall: false, entities: [] };
  const { ids, ambiguous } = mentioned(m);
  if (ambiguous)
    return { intent: 'ambiguous', agentCall: true, entities: ambiguous.map((e) => e.id) };
  if (has(m, /\bcompare\b|\bvs\.?\b|\bversus\b/))
    return {
      intent: 'compare',
      agentCall: true,
      entities: [...new Set([...(state.focus ? [state.focus] : []), ...ids])],
    };
  if (has(m, /\binfluence|\blinked\b|\bconnect|\bprinciples?\b|\bshare\b/))
    return { intent: 'connect', agentCall: true, entities: ids.length ? ids : state.selection };
  if (has(m, /\bexhibition\b|\bcurate\b/))
    return { intent: 'curate', agentCall: true, entities: state.selection };
  if (has(m, /\btowards\b|\bmore contemporary\b|\bonly modern\b|\bmake it\b/))
    return { intent: 'refine', agentCall: true, entities: state.selection };
  if (has(m, /tell me about|who (was|is)|what (was|is)/) && ids.length)
    return { intent: 'understand', agentCall: true, entities: ids.slice(0, 1) };
  if (ids.length) return { intent: 'discover', agentCall: true, entities: ids.slice(0, 1) };
  return { intent: 'unsupported', agentCall: false, entities: [] };
}

// ---------- composition ----------

const header = (label: string, root: string) => ({
  schemaVersion: '1.0' as const,
  surfaceId: 'main',
  revision: 1,
  intent: { label, confidence: 'high' as const },
  root,
});
const stack = (children: string[]): UINode => ({
  id: 'root',
  type: 'Stack',
  props: { direction: 'vertical' },
  children,
});
const uniqueSources = (ids: string[]): Source[] => [...new Set(ids)].map(toSource);
const nameOf = (id: string) => getEntity(id)?.name ?? id;

const profile = (e: Entity): UINode => ({
  id: 'profile',
  type: 'EntityProfile',
  props: {
    entityId: e.id,
    name: e.name,
    kind: e.kind,
    dates: e.dates,
    summary: e.summary,
    sourceRef: e.sourceId,
  },
});
const gallery = (id: string, title: string, works: Work[]): UINode => ({
  id,
  type: 'WorkGallery',
  props: {
    title,
    works: works.map((w) => ({
      id: w.id,
      title: w.title,
      maker: w.maker,
      year: w.year,
      material: w.material,
      tier: w.tier,
      rightsLabel: w.rightsLabel,
      sourceRef: w.sourceId,
    })),
  },
});
const relationList = (title: string, rels: Relation[], emptyText?: string): UINode => ({
  id: 'relations',
  type: 'RelationList',
  props: {
    title,
    relations: rels.map((r) => ({
      id: r.id,
      from: nameOf(r.from),
      to: nameOf(r.to),
      label: r.label,
      kind: r.kind,
      tier: r.tier,
      sourceRef: r.sourceId,
    })),
    ...(emptyText ? { emptyText } : {}),
  },
});

const CONTEMPORARY = ['sk4', 'vitsoe-606'];

function exhibition(theme: string, contemporary: boolean): UINode {
  const core = ['wassily', 'cesca', 'butterfly', 'conoid'];
  const works = [...core, ...(contemporary ? CONTEMPORARY : [])].map(
    (id) => FACTS.works.find((w) => w.id === id) as Work,
  );
  return {
    id: 'board',
    type: 'ExhibitionBoard',
    props: {
      theme,
      exhibits: works.map((w) =>
        CONTEMPORARY.includes(w.id)
          ? {
              id: w.id,
              title: w.title,
              maker: w.maker,
              year: w.year,
              rationale: `${w.material}. Shown for a shared aesthetic; no documented influence is recorded.`,
              claimKind: 'thematic',
              sourceRef: w.sourceId,
            }
          : {
              id: w.id,
              title: w.title,
              maker: w.maker,
              year: w.year,
              rationale: `${w.material}, ${w.year}.`,
              claimKind: 'documented',
              sourceRef: w.sourceId,
            },
      ),
    },
  };
}

export function compose(r: Route, state: MosaicState): UISpec | null {
  const entities = r.entities.map(getEntity).filter((e): e is Entity => !!e);
  switch (r.intent) {
    case 'discover':
    case 'understand': {
      const e = entities[0];
      if (!e) return null;
      const works = worksFor(e.id);
      const rels = r.intent === 'understand' ? relationsFor(e.id) : [];
      const nodes = [
        profile(e),
        ...(works.length ? [gallery('works', `Works · ${e.name}`, works)] : []),
        ...(rels.length ? [relationList(`${e.name}: relationships`, rels)] : []),
      ];
      const actions: UIAction[] = [
        {
          id: 'a_compare',
          kind: 'compare_add',
          componentId: 'profile',
          label: 'Add to comparison',
        },
        ...(works.length
          ? [{ id: 'a_select', kind: 'select', componentId: 'works', label: 'Select' }]
          : []),
      ];
      return {
        ...header(r.intent, 'root'),
        nodes: [stack(nodes.map((n) => n.id)), ...nodes],
        sources: uniqueSources([
          e.sourceId,
          ...works.map((w) => w.sourceId),
          ...rels.map((x) => x.sourceId),
        ]),
        actions,
      };
    }
    case 'compare': {
      const [a, b] = entities;
      if (!a || !b) return null;
      const wa = worksFor(a.id);
      const wb = worksFor(b.id);
      const span = (ws: Work[]) =>
        ws.length
          ? `${Math.min(...ws.map((w) => w.year))}–${Math.max(...ws.map((w) => w.year))}`
          : 'Not recorded';
      const mats = (ws: Work[]) =>
        [...new Set(ws.map((w) => w.material))].join('; ') || 'Not recorded';
      const cmp: UINode = {
        id: 'cmp',
        type: 'Comparison',
        props: {
          title: `${a.name} vs ${b.name}`,
          subjects: [
            { id: a.id, label: a.name },
            { id: b.id, label: b.name },
          ],
          rows: [
            {
              attribute: 'Works in this set',
              values: [
                { subjectId: a.id, value: span(wa), kind: 'fact' },
                { subjectId: b.id, value: span(wb), kind: 'fact' },
              ],
              sourceRef: 'src_fx_works',
            },
            {
              attribute: 'Main materials',
              values: [
                { subjectId: a.id, value: mats(wa), kind: 'fact' },
                { subjectId: b.id, value: mats(wb), kind: 'fact' },
              ],
              sourceRef: 'src_fx_works',
            },
          ],
        },
      };
      const nodes = [
        cmp,
        gallery('works_a', `Works · ${a.name}`, wa),
        gallery('works_b', `Works · ${b.name}`, wb),
      ];
      return {
        ...header('compare', 'root'),
        nodes: [stack(nodes.map((n) => n.id)), ...nodes],
        sources: uniqueSources([
          'src_fx_works',
          ...wa.map((w) => w.sourceId),
          ...wb.map((w) => w.sourceId),
        ]),
        actions: [
          {
            id: 'a_refine',
            kind: 'refine',
            componentId: 'cmp',
            label: 'Compare another attribute',
          },
        ],
      };
    }
    case 'connect': {
      const [a, b] = entities;
      // "Did Breuer influence Yanagi?": answer from documented links only.
      if (a && b && b.id !== 'japanese-furniture' && a.id !== 'japanese-furniture') {
        const links = documentedLinks(a.id, b.id);
        const note: UINode = {
          id: 'note',
          type: 'Text',
          props: links.length
            ? {
                text: `${links.length} documented link(s) between ${a.name} and ${b.name}.`,
                tone: 'fact',
                sourceRef: 'src_fx_relations',
              }
            : {
                text: `No documented link between ${a.name} and ${b.name} was found in our sources.`,
                tone: 'unavailable',
              },
        };
        const list = relationList(
          `${a.name} and ${b.name}`,
          links,
          'No documented link found in our sources.',
        );
        return {
          ...header('connect', 'root'),
          nodes: [stack(['note', 'relations']), note, list],
          sources: uniqueSources(['src_fx_relations']),
          actions: [],
        };
      }
      const ids = new Set(entities.map((e) => e.id));
      const rels = FACTS.relations.filter(
        (x) => ids.has(x.from) || ids.has(x.to) || x.id === 'r4' || x.id === 'r5',
      );
      const intro: UINode = {
        id: 'intro',
        type: 'Text',
        props: {
          text: 'Documented links come from relationship records; the shared principle is an interpretation and is labelled thematic.',
          tone: 'interpretation',
        },
      };
      return {
        ...header('connect', 'root'),
        nodes: [
          stack(['intro', 'relations']),
          intro,
          relationList('Shared principles and documented bridges', rels),
        ],
        sources: uniqueSources(rels.map((x) => x.sourceId)),
        actions: [],
      };
    }
    case 'curate':
    case 'refine': {
      const theme = state.theme ?? 'Honest materials and reduced form';
      const board = exhibition(theme, r.intent === 'refine');
      const nodes: UINode[] = [board];
      if (r.intent === 'refine')
        nodes.unshift({
          id: 'assume',
          type: 'AssumptionNote',
          props: {
            text: 'Assumed "contemporary" means post-war industrial design in this set; those additions are thematic, not documented influence.',
          },
        });
      return {
        ...header(r.intent === 'refine' ? 'refine exhibition' : 'curate', 'root'),
        nodes: [stack(nodes.map((n) => n.id)), ...nodes],
        sources: uniqueSources(['src_fx_works', 'src_fx_japan']),
        actions: [
          {
            id: 'a_refine',
            kind: 'refine',
            componentId: 'board',
            label: 'Make it more contemporary',
          },
        ],
      };
    }
    case 'ambiguous': {
      const node: UINode = {
        id: 'clarify',
        type: 'Clarify',
        props: {
          question: 'Which Albers do you mean?',
          options: entities.map((e) => ({ id: e.id, label: `${e.name} (${e.dates})` })),
          allowFreeText: false,
        },
      };
      return {
        ...header('clarify', 'clarify'),
        nodes: [node],
        sources: [],
        actions: [
          { id: 'a_pick', kind: 'clarify_answer', componentId: 'clarify', label: 'Choose' },
        ],
      };
    }
    case 'unsupported': {
      const node: UINode = {
        id: 'limit',
        type: 'LimitationNotice',
        props: {
          text: 'Mosaic explores design history from its sources. It cannot book tickets, check weather or generate new designs.',
          alternatives: [
            { id: 'bauhaus', label: 'Explore the Bauhaus' },
            { id: 'breuer', label: 'Learn about Marcel Breuer' },
          ],
        },
      };
      return {
        ...header('unsupported', 'limit'),
        nodes: [node],
        sources: [],
        actions: [
          { id: 'a_alt', kind: 'clarify_answer', componentId: 'limit', label: 'Try instead' },
        ],
      };
    }
    case 'investigate': {
      const refs = state.lastClaims.slice(0, 6);
      if (!refs.length) return null;
      const nodes: UINode[] = refs.map((id, i) => ({
        id: `src${i}`,
        type: 'SourceReference',
        props: { sourceRef: id },
      }));
      return {
        ...header('sources', 'root'),
        nodes: [
          {
            ...stack(nodes.map((n) => n.id)),
            props: { direction: 'vertical', label: 'Sources behind the last answer' },
          },
          ...nodes,
        ],
        sources: uniqueSources(refs),
        actions: [],
      };
    }
    case 'navigate':
      return null;
  }
}

/** Contextual state update after a composition (follow-ups resolve against focus, selection and theme). */
export function nextState(state: MosaicState, r: Route, spec: UISpec | null): MosaicState {
  const claims = spec ? spec.sources.map((s) => s.id) : state.lastClaims;
  switch (r.intent) {
    case 'discover':
    case 'understand':
      return { ...state, focus: r.entities[0] ?? state.focus, lastClaims: claims };
    case 'compare':
      return { ...state, selection: r.entities.slice(0, 4), lastClaims: claims };
    case 'connect':
      return {
        ...state,
        theme: state.theme ?? 'Honest materials and reduced form',
        lastClaims: claims,
      };
    case 'curate':
    case 'refine':
      return {
        ...state,
        theme: state.theme ?? 'Honest materials and reduced form',
        lastClaims: claims,
      };
    default:
      return state;
  }
}

/** Local, deterministic operations over the current surface: no agent call (FE-02). */
export function applyLocal(spec: UISpec, op: Exclude<LocalOp, 'back' | 'reset'>): UISpec {
  const nodes = spec.nodes.map((n) => {
    if (n.type !== 'WorkGallery') return n;
    const works = [...(n.props['works'] as { year: number; tier: number }[])];
    const next =
      op === 'sort-date' ? works.sort((a, b) => a.year - b.year) : works.filter((w) => w.tier <= 1);
    return { ...n, props: { ...n.props, works: next } };
  });
  // A gallery emptied by a filter is replaced by an honest note rather than an invalid empty gallery.
  const fixed = nodes.map((n) =>
    n.type === 'WorkGallery' && (n.props['works'] as unknown[]).length === 0
      ? {
          id: n.id,
          type: 'Text',
          props: { text: 'No works with reusable images in this set yet.', tone: 'unavailable' },
        }
      : n,
  );
  return {
    ...spec,
    revision: spec.revision + 1,
    nodes: fixed,
    actions: spec.actions.filter((a) => fixed.find((n) => n.id === a.componentId)?.type !== 'Text'),
  };
}

/** The demo request key for a step: same message + same context = same recorded answer. */
export const requestFor = (message: string, state: MosaicState): DemoKeyInput => ({
  model: MODELS.savedDemo,
  promptVersion: PROMPT_VERSION,
  payload: { focus: state.focus, selection: state.selection, theme: state.theme },
  question: message.trim(),
});

/** PRD v2 §F signature journey, plus the alternative and failure scenarios. */
export const SIGNATURE_JOURNEY = [
  'Show me Bauhaus',
  'Tell me about Marcel Breuer',
  'Compare with Japanese furniture',
  'What principles do they share?',
  'Make an exhibition about that',
  'Move it towards contemporary works',
] as const;
export const SIDE_SCENARIOS = [
  'Albers',
  'Did Breuer influence Yanagi?',
  'Book me a ticket to the Bauhaus',
] as const;
