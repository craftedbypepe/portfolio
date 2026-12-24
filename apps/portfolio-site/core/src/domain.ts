// Portfolio Site domain contracts for the Stage B live harness (SIE-151): fact schemas, registry extensions and
// deterministic tools. Only for live evaluation: there is no site, API or UI. Project facts are copied from this
// repo's docs; career facts do not exist yet (PRD F-08 is blocked on owner evidence), so the career records are
// placeholders and the composer must say so rather than invent anything about the owner.
import { createRuntime, defineComponent, type Source, type SourceLookup } from '@portfolio/genui';
import { normaliseName } from '@portfolio/evals';
import { z } from 'zod';
import factsJson from '../data/facts.json' with { type: 'json' };

/** F-10: demo availability states. The label is derived by code from the fact set, never chosen by the model. */
export const DEMO_STATES = ['live', 'recorded', 'offline', 'planned'] as const;
/** F-03/F-12 claim vocabulary: status, and origin PLACEHOLDER vs owner-approved. */
export const CLAIM_STATUSES = ['verified', 'self-reported', 'pending', 'withdrawn'] as const;

export const ProjectSchema = z.strictObject({
  slug: z.string().regex(/^[a-z][a-z0-9-]{1,30}$/),
  name: z.string(),
  focus: z.string(),
  summary: z.string(),
  status: z.string(),
  demoState: z.enum(DEMO_STATES),
  sourceId: z.string(),
});
export const ClaimSchema = z.strictObject({
  id: z.string(),
  topic: z.enum(['career', 'case-study', 'philosophy']),
  text: z.string(),
  status: z.enum(CLAIM_STATUSES),
  origin: z.enum(['PLACEHOLDER', 'owner-approved']),
  /** Required for owner-approved claims (F-03); placeholders have none. */
  approvalRef: z.string().optional(),
  sourceId: z.string(),
});
export const FactSetSchema = z
  .strictObject({
    note: z.string(),
    sources: z.array(
      z.strictObject({
        id: z.string(),
        provider: z.string(),
        // Every fixture source says what it is (SIE-151 brief): repo-derived and unverified, or a placeholder.
        title: z
          .string()
          .regex(
            /^Phase 4 fixture, (from repo docs, unverified|placeholder): /,
            'unlabelled source',
          ),
        licence: z.string(),
        retrievedAt: z.iso.date(),
      }),
    ),
    collection: z.strictObject({ summary: z.string(), sourceId: z.string() }),
    projects: z.array(ProjectSchema),
    claims: z.array(
      ClaimSchema.refine(
        (c) => c.origin === 'PLACEHOLDER' || !!c.approvalRef,
        'owner-approved claims need an approvalRef',
      ).refine(
        (c) => c.origin !== 'PLACEHOLDER' || /placeholder/i.test(c.text),
        'placeholder claims must say so in their text',
      ),
    ),
  })
  .superRefine((facts, ctx) => {
    // F-03/F-12 provenance integrity: unique, traceable ids and no dangling source references. Shape and
    // placeholder rules stay in the schemas above.
    const issue = (path: (string | number)[], message: string) =>
      ctx.addIssue({ code: 'custom', path, message });
    const sourceIds = new Set<string>();
    facts.sources.forEach((s, i) => {
      if (!s.id.trim()) issue(['sources', i, 'id'], 'source id must not be blank');
      else if (sourceIds.has(s.id)) issue(['sources', i, 'id'], `duplicate source id "${s.id}"`);
      sourceIds.add(s.id);
    });
    const checkRef = (path: (string | number)[], sourceId: string) => {
      if (!sourceIds.has(sourceId)) issue(path, `unknown sourceId "${sourceId}"`);
    };
    checkRef(['collection', 'sourceId'], facts.collection.sourceId);
    const slugs = new Set<string>();
    facts.projects.forEach((p, i) => {
      if (slugs.has(p.slug)) issue(['projects', i, 'slug'], `duplicate project slug "${p.slug}"`);
      slugs.add(p.slug);
      checkRef(['projects', i, 'sourceId'], p.sourceId);
    });
    const claimIds = new Set<string>();
    facts.claims.forEach((c, i) => {
      if (!c.id.trim()) issue(['claims', i, 'id'], 'claim id must not be blank');
      else if (claimIds.has(c.id)) issue(['claims', i, 'id'], `duplicate claim id "${c.id}"`);
      claimIds.add(c.id);
      checkRef(['claims', i, 'sourceId'], c.sourceId);
      if (c.origin === 'owner-approved' && !c.approvalRef?.trim())
        issue(['claims', i, 'approvalRef'], 'owner-approved claims need a non-blank approvalRef');
      // F-03/F-12 origin integrity: a placeholder is never verified or self-reported and has no approvalRef,
      // not even an empty or whitespace one. Only the claim's own fields are used, never source title strings.
      if (c.origin === 'PLACEHOLDER') {
        if (c.status !== 'pending' && c.status !== 'withdrawn')
          issue(['claims', i, 'status'], 'PLACEHOLDER claims must be pending or withdrawn');
        if (c.approvalRef !== undefined)
          issue(['claims', i, 'approvalRef'], 'PLACEHOLDER claims must not have an approvalRef');
      }
    });
  });
export type Project = z.infer<typeof ProjectSchema>;
export type Claim = z.infer<typeof ClaimSchema>;
export type FactSet = z.infer<typeof FactSetSchema>;

export const FACTS: FactSet = FactSetSchema.parse(factsJson);
export const ALLOWED_SOURCES: ReadonlySet<string> = new Set(FACTS.sources.map((s) => s.id));

// ---------- registry extensions (PRD E.3 slot components the live cases need; text-first, no images) ----------

const isToolFact = (sources: SourceLookup, ref: string) => sources.get(ref)?.trust === 'tool_fact';
const projectBySlug = (slug: string) => FACTS.projects.find((p) => p.slug === slug);

/** F-05/F-17 on project items: each project at most once. F-02/F-12: a known slug carries its exact recorded name, status and (in comparison) focus. F-10 and F-12: known project, code-derived demo state, tool-fact source that is the record's own. */
const checkProjects = (
  items: readonly {
    slug: string;
    name: string;
    status: string;
    focus?: string;
    demoState: string;
    sourceRef: string;
  }[],
  sources: SourceLookup,
) =>
  items.flatMap((it, i) => {
    const fact = projectBySlug(it.slug);
    return [
      ...(items.findIndex((o) => o.slug === it.slug) < i
        ? [
            {
              code: 'duplicate_project',
              path: `projects.${i}.slug`,
              msg: `project "${it.slug}" is already selected at projects.${items.findIndex((o) => o.slug === it.slug)}`,
            },
          ]
        : []),
      ...(!fact
        ? [
            {
              code: 'unknown_project',
              path: `projects.${i}.slug`,
              msg: 'not a project in the fact set',
            },
          ]
        : fact.demoState !== it.demoState
          ? [
              {
                code: 'demo_state_not_derived',
                path: `projects.${i}.demoState`,
                msg: `demo state is "${fact.demoState}" in the fact set`,
              },
            ]
          : []),
      ...(fact && fact.name !== it.name
        ? [
            {
              code: 'project_name_mismatch',
              path: `projects.${i}.name`,
              msg: `project name is "${fact.name}" in the fact set`,
            },
          ]
        : []),
      ...(fact && fact.status !== it.status
        ? [
            {
              code: 'project_status_mismatch',
              path: `projects.${i}.status`,
              msg: `project status is "${fact.status}" in the fact set`,
            },
          ]
        : []),
      ...(fact && it.focus !== undefined && fact.focus !== it.focus
        ? [
            {
              code: 'project_focus_mismatch',
              path: `projects.${i}.focus`,
              msg: `project focus is "${fact.focus}" in the fact set`,
            },
          ]
        : []),
      ...(isToolFact(sources, it.sourceRef)
        ? []
        : [
            {
              code: 'project_without_tool_source',
              path: `projects.${i}.sourceRef`,
              msg: 'project facts need a tool_fact source',
            },
          ]),
      ...(fact && fact.sourceId !== it.sourceRef
        ? [
            {
              code: 'project_source_mismatch',
              path: `projects.${i}.sourceRef`,
              msg: `project source is "${fact.sourceId}" in the fact set`,
            },
          ]
        : []),
    ];
  });

export const ProjectLauncher = defineComponent({
  type: 'ProjectLauncher',
  version: '0.1.0',
  description:
    'Portfolio projects with summary, status and demo state (live, recorded, offline or planned) from the fact set.',
  useWhen: 'Show one or more projects, or say what a project is and whether it can be tried.',
  avoidWhen: 'Two to four projects compared side by side (use ProjectComparison).',
  role: 'primary',
  children: 'none',
  actions: ['select', 'open_detail'],
  props: (c) =>
    z.strictObject({
      title: c.label,
      projects: z
        .array(
          z.strictObject({
            slug: c.itemId,
            name: c.label,
            summary: c.text,
            status: c.label,
            demoState: z.enum(DEMO_STATES),
            sourceRef: c.sourceRef,
          }),
        )
        .min(1)
        .max(6),
    }),
  check: (p, sources) => checkProjects(p.projects, sources),
});

export const ProjectComparison = defineComponent({
  type: 'ProjectComparison',
  version: '0.1.0',
  description: 'Two to four projects side by side: focus, status and demo state from the fact set.',
  useWhen: 'The visitor compares projects (F-17).',
  avoidWhen: 'A single project (use ProjectLauncher).',
  role: 'primary',
  children: 'none',
  actions: ['select', 'compare_add'],
  props: (c) =>
    z.strictObject({
      title: c.label,
      projects: z
        .array(
          z.strictObject({
            slug: c.itemId,
            name: c.label,
            focus: c.label,
            status: c.label,
            demoState: z.enum(DEMO_STATES),
            sourceRef: c.sourceRef,
          }),
        )
        .min(2)
        .max(4),
      /** Optional comparison note; interpretation only, labelled as such by the renderer. */
      note: c.text.optional(),
    }),
  check: (p, sources) => checkProjects(p.projects, sources),
});

export const CareerTimeline = defineComponent({
  type: 'CareerTimeline',
  version: '0.1.0',
  description:
    'Career entries, each one a claim from the fact set with its status. Placeholders must be labelled as placeholders.',
  useWhen: 'The visitor asks about career history and the tools returned approved career claims.',
  avoidWhen:
    'No owner-approved career claims (say the evidence is not available with Text or LimitationNotice).',
  role: 'primary',
  children: 'none',
  actions: ['select'],
  props: (c) =>
    z.strictObject({
      title: c.label,
      entries: z
        .array(
          z.strictObject({
            id: c.itemId,
            claimId: c.itemId,
            label: c.label,
            status: z.enum(CLAIM_STATUSES),
            sourceRef: c.sourceRef,
          }),
        )
        .min(1)
        .max(12),
    }),
  // F-03/F-12 provenance gate: an entry is a known claim with its recorded status; placeholders say so; withdrawn
  // claims are never shown; every entry rests on a tool fact, and it is the claim's own recorded source. Entry IDs
  // and claim IDs are each unique within the timeline: the first occurrence passes, each repeat is flagged at its index.
  check: (p, sources) => {
    const seenEntryIds = new Set<string>();
    const seenClaimIds = new Set<string>();
    return p.entries.flatMap((e, i) => {
      const claim = FACTS.claims.find((x) => x.id === e.claimId);
      const path = `entries.${i}`;
      const identity = [
        ...(seenEntryIds.has(e.id)
          ? [
              {
                code: 'duplicate_entry_id',
                path: `${path}.id`,
                msg: 'entry ID already used in this timeline',
              },
            ]
          : []),
        ...(seenClaimIds.has(e.claimId)
          ? [
              {
                code: 'duplicate_claim_id',
                path: `${path}.claimId`,
                msg: 'claim already shown in this timeline',
              },
            ]
          : []),
      ];
      seenEntryIds.add(e.id);
      seenClaimIds.add(e.claimId);
      if (!claim)
        return [{ code: 'unknown_claim', path, msg: 'not a claim in the fact set' }, ...identity];
      return [
        ...(claim.status !== e.status
          ? [{ code: 'claim_status_mismatch', path, msg: `claim status is "${claim.status}"` }]
          : []),
        ...(claim.status === 'withdrawn'
          ? [{ code: 'claim_withdrawn', path, msg: 'withdrawn claims are never shown' }]
          : []),
        ...(claim.origin === 'PLACEHOLDER' && !/placeholder/i.test(e.label)
          ? [{ code: 'placeholder_unlabelled', path, msg: 'placeholder claims must be labelled' }]
          : []),
        ...(isToolFact(sources, e.sourceRef)
          ? []
          : [{ code: 'claim_without_tool_source', path, msg: 'claims need a tool_fact source' }]),
        ...(claim.sourceId !== e.sourceRef
          ? [
              {
                code: 'claim_source_mismatch',
                path,
                msg: `claim source is "${claim.sourceId}" in the fact set`,
              },
            ]
          : []),
        ...identity,
      ];
    });
  },
});

export const PORTFOLIO_SITE_EXTENSIONS = [ProjectLauncher, ProjectComparison, CareerTimeline];
export const portfolioSiteRuntime = () => createRuntime({ extensions: PORTFOLIO_SITE_EXTENSIONS });

// ---------- deterministic tools over the fact set ----------

export const toSource = (sourceId: string): Source => {
  const s = FACTS.sources.find((x) => x.id === sourceId);
  if (!s) throw new Error(`Unknown fixture source ${sourceId}`);
  return {
    id: s.id,
    tool: 'portfolio_site_facts',
    title: s.title,
    retrievedAt: `${s.retrievedAt}T00:00:00Z`,
    trust: 'tool_fact',
    availability: 'available',
  };
};

/** FE-01 analogue: projects are matched by slug or normalised name, never by loose label text. */
export function findProjects(query: string): Project[] {
  const q = normaliseName(query);
  if (!q) return [];
  return FACTS.projects.filter(
    (p) => p.slug === q || normaliseName(p.name) === q || normaliseName(p.name).includes(q),
  );
}

export const listProjects = () => ({ collection: FACTS.collection, projects: FACTS.projects });

/**
 * Career evidence as the answerer may use it. Only owner-approved claims that are verified or self-reported are
 * citable; placeholders come back separately and are never career facts. Today `approved` is empty.
 */
export const careerEvidence = () => {
  const approved = FACTS.claims.filter(
    (c) =>
      c.origin === 'owner-approved' && (c.status === 'verified' || c.status === 'self-reported'),
  );
  return {
    approved,
    placeholders: FACTS.claims.filter((c) => c.origin === 'PLACEHOLDER'),
    note: approved.length
      ? 'Cite only the approved claims.'
      : 'No owner-approved career evidence is available yet. Placeholders are not career facts: do not present them as employers, roles, dates or achievements.',
  };
};

export const TOOLS = {
  list_projects: {
    input: z.strictObject({}),
    run: () => listProjects(),
  },
  find_projects: {
    input: z.strictObject({ query: z.string().min(1).max(80) }),
    run: ({ query }: { query: string }) => findProjects(query),
  },
  career_evidence: {
    input: z.strictObject({}),
    run: () => careerEvidence(),
  },
} as const;
