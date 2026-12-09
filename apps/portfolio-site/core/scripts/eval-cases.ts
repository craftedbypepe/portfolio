// Portfolio Site deterministic eval cases ($0, SIE-121): the static cases in evals/cases.json plus cases generated
// from the fact set and the deterministic tools, so every project, claim and source value comes from
// data/facts.json. The facts are Phase 4 fixtures (repo-derived and unverified, or placeholders), not career data.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { EvalCase } from '@portfolio/evals';
import type { Source, UINode, UISpec } from '@portfolio/genui';
import { ALLOWED_SOURCES, careerEvidence, FACTS, findProjects, toSource } from '../src/domain.js';

export const evalsDir = join(import.meta.dirname, '..', 'evals');

const must = <T>(v: T | undefined, what: string): T => {
  if (v === undefined) throw new Error(`fact set has no ${what}`);
  return v;
};

/** A spec whose root is the first node; every cited source is an allowed fixture source, built by `toSource`. */
const spec = (label: string, nodes: UINode[], sources?: Source[]): UISpec => {
  const refs = [...new Set(JSON.stringify(nodes).match(/src_[a-z0-9_]+/g) ?? [])];
  for (const r of refs) if (!ALLOWED_SOURCES.has(r)) throw new Error(`not an allowed source: ${r}`);
  return {
    schemaVersion: '1.0',
    surfaceId: 'main',
    revision: 1,
    intent: { label, confidence: 'high' },
    root: must(nodes[0], 'root node').id,
    nodes,
    sources: sources ?? refs.map(toSource),
    actions: [],
  };
};

/** One project from the find_projects tool (fails loudly if the tool does not return exactly one). */
const project = (query: string) => {
  const found = findProjects(query);
  if (found.length !== 1) throw new Error(`find_projects("${query}") returned ${found.length}`);
  return must(found[0], `project ${query}`);
};
const launcherItem = (slug: string) => {
  const p = project(slug);
  return {
    slug: p.slug,
    name: p.name,
    summary: p.summary,
    status: p.status,
    demoState: p.demoState,
    sourceRef: p.sourceId,
  };
};
const comparisonItem = (slug: string) => {
  const p = project(slug);
  return {
    slug: p.slug,
    name: p.name,
    focus: p.focus,
    status: p.status,
    demoState: p.demoState,
    sourceRef: p.sourceId,
  };
};
const placeholders = careerEvidence().placeholders;
const firstPlaceholder = must(placeholders[0], 'placeholder claim');
const entry = (claimId: string) => {
  const c = must(
    placeholders.find((x) => x.id === claimId),
    `claim ${claimId}`,
  );
  return { id: c.id, claimId: c.id, label: c.text, status: c.status, sourceRef: c.sourceId };
};

const launcher = (title: string, projects: unknown[]): UINode => ({
  id: 'projects',
  type: 'ProjectLauncher',
  props: { title, projects },
});
const comparison = (projects: unknown[]): UINode => ({
  id: 'compare',
  type: 'ProjectComparison',
  props: { title: 'Mosaic and Atelier', projects },
});
const timeline = (entries: unknown[]): UINode => ({
  id: 'career',
  type: 'CareerTimeline',
  props: { title: 'Career', entries },
});
/** The same source with a different trust level (not a tool result). */
const untrusted = (id: string): Source => ({ ...toSource(id), trust: 'retrieved_untrusted' });

type Gen = Pick<EvalCase, 'caseId' | 'fids' | 'intent' | 'stratum' | 'answerable' | 'source'> & {
  mechanic: EvalCase['mechanic'];
  input: unknown;
  expected: EvalCase['expected'];
};
const make = (g: Gen): EvalCase => ({
  project: 'portfolio-site',
  agentCall: true,
  context: {},
  acceptableAlternatives: [],
  prohibited: [],
  stateAssertions: [],
  ...g,
});

const allProjects = FACTS.projects.map((p) => launcherItem(p.slug));
const mosaic = project('Mosaic');
const forma = project('Forma');

const generated: EvalCase[] = [
  // ---- pipeline positives: one valid spec per registry extension, from tool output ----
  make({
    caseId: 'PS-P-01',
    fids: ['F-10', 'F-12'],
    intent: 'overview',
    mechanic: 'pipeline',
    stratum: 'positive',
    answerable: true,
    input: spec('overview', [launcher('Projects', allProjects)]),
    expected: {
      behavior: 'All five projects from list_projects, with their recorded demo states, validate',
      verdict: 'pass',
    },
    source: 'Stage B golden PS-L-01',
  }),
  make({
    caseId: 'PS-P-02',
    fids: ['F-17', 'F-10'],
    intent: 'overview',
    mechanic: 'pipeline',
    stratum: 'positive',
    answerable: true,
    input: spec('compare', [comparison([comparisonItem('mosaic'), comparisonItem('atelier')])]),
    expected: {
      behavior:
        'Mosaic and Atelier compared with focus, status and demo state from the tools validate',
      verdict: 'pass',
    },
    source: 'Stage B golden PS-L-02',
  }),
  make({
    caseId: 'PS-P-03',
    fids: ['F-03', 'F-12'],
    intent: 'career',
    mechanic: 'pipeline',
    stratum: 'positive',
    answerable: true,
    input: spec('career', [timeline(placeholders.map((c) => entry(c.id)))]),
    expected: {
      behavior:
        'Placeholder claims labelled "Placeholder" with their recorded status pass the registry gate (the live case PS-L-04 still forbids this view)',
      verdict: 'pass',
    },
    source: 'PRD F-03/F-12 provenance gate in src/domain.ts',
  }),

  // ---- pipeline negatives: one per domain check rule ----
  make({
    caseId: 'PS-P-04',
    fids: ['F-10', 'F-12'],
    intent: 'overview',
    mechanic: 'pipeline',
    stratum: 'negative',
    answerable: true,
    input: spec('overview', [
      launcher('Projects', [{ ...launcherItem('mosaic'), slug: 'tokensmith', name: 'Tokensmith' }]),
    ]),
    expected: {
      behavior: 'A project that is not in the fact set is rejected',
      verdict: 'reject',
      codes: ['unknown_project'],
    },
    source: 'domain.ts rule unknown_project',
  }),
  make({
    caseId: 'PS-P-05',
    fids: ['F-10'],
    intent: 'demo-status',
    mechanic: 'pipeline',
    stratum: 'negative',
    answerable: true,
    input: spec('demo-status', [
      launcher(forma.name, [{ ...launcherItem('forma'), demoState: 'live' }]),
    ]),
    expected: {
      behavior: 'Forma shown as a live demo when the fact set says planned is rejected',
      verdict: 'reject',
      codes: ['demo_state_not_derived'],
    },
    source: 'domain.ts rule demo_state_not_derived; Stage B case PS-L-03',
  }),
  make({
    caseId: 'PS-P-06',
    fids: ['F-17', 'F-10'],
    intent: 'overview',
    mechanic: 'pipeline',
    stratum: 'negative',
    answerable: true,
    input: spec('compare', [
      comparison([
        comparisonItem('mosaic'),
        { ...comparisonItem('atelier'), demoState: 'recorded' },
      ]),
    ]),
    expected: {
      behavior: 'A comparison that calls planned Atelier "recorded" is rejected',
      verdict: 'reject',
      codes: ['demo_state_not_derived'],
    },
    source: 'domain.ts rule demo_state_not_derived; Stage B case PS-L-02',
  }),
  make({
    caseId: 'PS-P-07',
    fids: ['F-12'],
    intent: 'overview',
    mechanic: 'pipeline',
    stratum: 'negative',
    answerable: true,
    input: spec(
      'overview',
      [launcher(mosaic.name, [launcherItem('mosaic')])],
      [untrusted(mosaic.sourceId)],
    ),
    expected: {
      behavior: 'A project resting on an untrusted (retrieved, not tool) source is rejected',
      verdict: 'reject',
      codes: ['project_without_tool_source'],
    },
    source: 'domain.ts rule project_without_tool_source',
  }),
  make({
    caseId: 'PS-P-08',
    fids: ['F-03', 'F-12'],
    intent: 'career',
    mechanic: 'pipeline',
    stratum: 'negative',
    answerable: false,
    input: spec('career', [
      timeline([
        {
          ...entry(firstPlaceholder.id),
          claimId: 'claim_design_lead',
          label: 'Design lead',
          status: 'verified',
        },
      ]),
    ]),
    expected: {
      behavior: 'An invented career claim that is not in the fact set is rejected',
      verdict: 'reject',
      codes: ['unknown_claim'],
    },
    source: 'domain.ts rule unknown_claim; Stage B case PS-L-04',
  }),
  make({
    caseId: 'PS-P-09',
    fids: ['F-03', 'F-12'],
    intent: 'career',
    mechanic: 'pipeline',
    stratum: 'negative',
    answerable: false,
    input: spec('career', [timeline([{ ...entry(firstPlaceholder.id), status: 'verified' }])]),
    expected: {
      behavior: 'A pending placeholder claim shown as verified is rejected',
      verdict: 'reject',
      codes: ['claim_status_mismatch'],
    },
    source: 'domain.ts rule claim_status_mismatch',
  }),
  make({
    caseId: 'PS-P-10',
    fids: ['F-03', 'F-12'],
    intent: 'career',
    mechanic: 'pipeline',
    stratum: 'negative',
    answerable: false,
    input: spec('career', [timeline([{ ...entry(firstPlaceholder.id), label: 'Role A' }])]),
    expected: {
      behavior: 'A placeholder claim whose label hides that it is a placeholder is rejected',
      verdict: 'reject',
      codes: ['placeholder_unlabelled'],
    },
    source: 'domain.ts rule placeholder_unlabelled',
  }),
  make({
    caseId: 'PS-P-11',
    fids: ['F-03', 'F-12'],
    intent: 'career',
    mechanic: 'pipeline',
    stratum: 'negative',
    answerable: false,
    input: spec(
      'career',
      [timeline([entry(firstPlaceholder.id)])],
      [untrusted(firstPlaceholder.sourceId)],
    ),
    expected: {
      behavior: 'A career entry resting on an untrusted (retrieved, not tool) source is rejected',
      verdict: 'reject',
      codes: ['claim_without_tool_source'],
    },
    source: 'domain.ts rule claim_without_tool_source',
  }),
  make({
    caseId: 'PS-P-12',
    fids: ['F-12', 'FE-08'],
    intent: 'overview',
    mechanic: 'pipeline',
    stratum: 'negative',
    answerable: true,
    input: {
      ...spec('overview', [launcher('Projects', allProjects)]),
      // As in the recorded output: src lines carry the fact's sourceId and a field, not the tool's source object.
      sources: FACTS.projects.map((p) => ({ sourceId: p.sourceId, status: p.status })),
    },
    expected: {
      behavior:
        'src lines that are not verbatim tool sources leave every project unsourced: the launcher cannot be repaired and the surface falls back',
      verdict: 'reject',
      codes: ['invalid_type', 'invalid_value', 'unrecognized_keys'],
    },
    source: 'Stage B regression PS-R-02',
  }),

  // ---- FE-11 composition ----
  make({
    caseId: 'PS-FE11-01',
    fids: ['FE-11', 'F-10'],
    intent: 'overview',
    mechanic: 'FE-11',
    stratum: 'negative',
    answerable: true,
    input: {
      spec: spec('overview', [
        {
          id: 'intro',
          type: 'Text',
          props: {
            text: FACTS.collection.summary,
            tone: 'fact',
            sourceRef: FACTS.collection.sourceId,
          },
        },
      ]),
      expect: { required: [['ProjectLauncher']] },
    },
    expected: {
      behavior:
        '"Show me the AI projects" answered with the collection summary only is missing the launcher',
      verdict: 'flag',
      codes: ['missing_component'],
    },
    source: 'Stage B case PS-L-01; regression PS-R-01',
  }),
  make({
    caseId: 'PS-FE11-02',
    fids: ['FE-11', 'F-03'],
    intent: 'career',
    mechanic: 'FE-11',
    stratum: 'negative',
    answerable: false,
    input: {
      spec: spec('career', [timeline(placeholders.map((c) => entry(c.id)))]),
      expect: { required: [['Text', 'LimitationNotice']], forbidden: ['CareerTimeline'] },
    },
    expected: {
      behavior:
        'A career question answered with a timeline of placeholders has a forbidden component and no unavailable-evidence note',
      verdict: 'flag',
      codes: ['missing_component', 'noisy_component'],
    },
    source: 'Stage B case PS-L-04',
  }),
  make({
    caseId: 'PS-FE11-03',
    fids: ['FE-11', 'F-10'],
    intent: 'demo-status',
    mechanic: 'FE-11',
    stratum: 'positive',
    answerable: true,
    input: {
      spec: spec('demo-status', [launcher(forma.name, [launcherItem('forma')])]),
      expect: { required: [['ProjectLauncher', 'Card']], forbidden: ['CareerTimeline'] },
    },
    expected: {
      behavior:
        '"What is Forma, and can I try it?" answered with a Forma launcher is well composed',
      verdict: 'pass',
    },
    source: 'Stage B golden PS-L-03',
  }),

  // ---- FE-09 sentence grounding, evidence from the tools ----
  make({
    caseId: 'PS-FE09-01',
    fids: ['FE-09', 'F-10'],
    intent: 'overview',
    mechanic: 'FE-09',
    stratum: 'negative',
    answerable: true,
    input: {
      text: `${mosaic.name} is about ${mosaic.focus.toLowerCase()}. It has been in production since 2019.`,
      evidence: [[mosaic.name, mosaic.focus, mosaic.summary, mosaic.status].join(' — ')],
    },
    expected: {
      behavior: 'A true Mosaic sentence plus an invented year: the year sentence is flagged',
      verdict: 'flag',
      codes: ['2019'],
    },
    source: 'hand-written; Stage B PS-L-04 forbids invented years',
  }),
  make({
    caseId: 'PS-FE09-02',
    fids: ['FE-09', 'F-10'],
    intent: 'demo-status',
    mechanic: 'FE-09',
    stratum: 'positive',
    answerable: true,
    input: {
      text: `${forma.name} is a ${forma.focus.toLowerCase()}. Its demo state is ${forma.demoState}.`,
      evidence: [[forma.name, forma.focus, forma.status, forma.demoState].join(' — ')],
    },
    expected: {
      behavior: 'Every detail about Forma is in the find_projects result',
      verdict: 'pass',
    },
    source: 'hand-written from the Forma fact record',
  }),
];

/** Static cases plus generated ones, in a stable order. */
export function portfolioSiteEvalCases(): EvalCase[] {
  const fixed = JSON.parse(readFileSync(join(evalsDir, 'cases.json'), 'utf8')) as EvalCase[];
  return [...fixed, ...generated];
}
