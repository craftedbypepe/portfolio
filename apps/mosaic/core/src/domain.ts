// Mosaic domain contracts (Phase 4 harness, SIE-149): fact schemas, registry extensions and deterministic tools.
// Facts come only from tools over the fact set; the composer and the model never invent them.
import { createRuntime, defineComponent, type Source } from '@portfolio/genui';
import { matchEntity, normaliseName } from '@portfolio/evals';
import { z } from 'zod';
import factsJson from '../data/facts.json' with { type: 'json' };

export const EntitySchema = z.strictObject({
  id: z.string(),
  kind: z.enum(['movement', 'person', 'tradition', 'school']),
  name: z.string(),
  ids: z.array(z.string()),
  dates: z.string(),
  summary: z.string(),
  sourceId: z.string(),
});
export const WorkSchema = z.strictObject({
  id: z.string(),
  title: z.string(),
  makerId: z.string(),
  maker: z.string(),
  year: z.number().int(),
  material: z.string(),
  groupId: z.string(),
  /** Rights tier (PRD PC-01): 1 open both layers … 4 restricted. Phase 4 ships no images at any tier. */
  tier: z.number().int().min(1).max(4),
  rightsLabel: z.string(),
  sourceId: z.string(),
});
export const RelationSchema = z.strictObject({
  id: z.string(),
  from: z.string(),
  to: z.string(),
  label: z.string(),
  /** F-06: documented links have a source; thematic links are interpretation and must say so. */
  kind: z.enum(['documented', 'thematic']),
  tier: z.enum(['VERIFIED', 'REPORTED']),
  sourceId: z.string(),
});
const FactSetShape = z.strictObject({
  note: z.string(),
  sources: z.array(
    z.strictObject({
      id: z.string(),
      provider: z.string(),
      title: z.string(),
      licence: z.string(),
      retrievedAt: z.iso.date(),
    }),
  ),
  entities: z.array(EntitySchema),
  works: z.array(WorkSchema),
  relations: z.array(RelationSchema),
});

/**
 * Ingestion integrity: IDs are non-blank and unique within each collection, every sourceId resolves to a source, and
 * relation endpoints resolve to entities. Work makerId/groupId are deliberately not checked: the fixture has some
 * without entity records.
 */
export const FactSetSchema = FactSetShape.superRefine((facts, ctx) => {
  const collections = ['sources', 'entities', 'works', 'relations'] as const;
  const known = Object.fromEntries(
    collections.map((k) => [k, new Set<string>()] as const),
  ) as Record<(typeof collections)[number], Set<string>>;
  for (const key of collections) {
    facts[key].forEach((item, i) => {
      if (item.id.trim() === '') {
        ctx.addIssue({ code: 'custom', path: [key, i, 'id'], message: `Blank ${key} id` });
      } else if (known[key].has(item.id)) {
        ctx.addIssue({
          code: 'custom',
          path: [key, i, 'id'],
          message: `Duplicate ${key} id "${item.id}"`,
        });
      }
      known[key].add(item.id);
    });
  }
  for (const key of ['entities', 'works', 'relations'] as const) {
    facts[key].forEach((item, i) => {
      if (!known.sources.has(item.sourceId)) {
        ctx.addIssue({
          code: 'custom',
          path: [key, i, 'sourceId'],
          message: `Unknown source "${item.sourceId}"`,
        });
      }
    });
  }
  // Stable identity (SIE-173): alias tokens are exact, case-sensitive and trimmed. They must be non-blank, unique
  // within and across entities, and must not collide with a different entity's primary ID.
  const primaryOwner = new Map<string, { index: number; rawId: string }>();
  facts.entities.forEach((e, i) => {
    const token = e.id.trim();
    if (token === '') return;
    const holder = primaryOwner.get(token);
    if (holder === undefined) {
      primaryOwner.set(token, { index: i, rawId: e.id });
    } else if (holder.rawId !== e.id) {
      // Exact duplicates are already reported above; this catches ids differing only by surrounding whitespace.
      ctx.addIssue({
        code: 'custom',
        path: ['entities', i, 'id'],
        message: `Duplicate entities id "${token}" after trimming (collides with entities.${holder.index})`,
      });
    }
  });
  const aliasOwner = new Map<string, number>();
  facts.entities.forEach((e, i) => {
    const own = new Set<string>();
    e.ids.forEach((alias, j) => {
      const token = alias.trim();
      const path = ['entities', i, 'ids', j];
      if (token === '') {
        ctx.addIssue({ code: 'custom', path, message: 'Blank entity alias' });
        return;
      }
      if (own.has(token)) {
        ctx.addIssue({ code: 'custom', path, message: `Duplicate alias "${token}" within entity` });
        return;
      }
      own.add(token);
      const aliasHolder = aliasOwner.get(token);
      const primaryHolder = primaryOwner.get(token);
      if (
        (aliasHolder !== undefined && aliasHolder !== i) ||
        (primaryHolder !== undefined && primaryHolder.index !== i)
      ) {
        ctx.addIssue({
          code: 'custom',
          path,
          message: `Alias "${token}" collides with another entity's identity`,
        });
      }
      if (aliasHolder === undefined) aliasOwner.set(token, i);
    });
  });
  facts.relations.forEach((r, i) => {
    for (const end of ['from', 'to'] as const) {
      if (!known.entities.has(r[end])) {
        ctx.addIssue({
          code: 'custom',
          path: ['relations', i, end],
          message: `Unresolved relation endpoint "${r[end]}"`,
        });
      }
    }
  });
});
export type Entity = z.infer<typeof EntitySchema>;
export type Work = z.infer<typeof WorkSchema>;
export type Relation = z.infer<typeof RelationSchema>;
export type FactSet = z.infer<typeof FactSetSchema>;

export const FACTS: FactSet = FactSetSchema.parse(factsJson);

// ---------- registry extensions (text-first on the sketch theme; no images in Phase 4) ----------

export const EntityProfile = defineComponent({
  type: 'EntityProfile',
  version: '0.1.0',
  description: 'One creative, movement or tradition with dates, summary and source.',
  useWhen: 'understand or discover a single entity.',
  avoidWhen: 'Several entities side by side (use ComparisonTable).',
  role: 'primary',
  children: 'none',
  actions: ['select', 'compare_add', 'save'],
  props: (c) =>
    z.strictObject({
      entityId: c.itemId,
      name: c.label,
      kind: c.label,
      dates: c.label,
      summary: c.text,
      sourceRef: c.sourceRef,
    }),
  // F-03/F-09: identity and provenance must equal the recorded entity the profile names (exact ID, canonical name,
  // kind, dates, source) and cite a genuine tool_fact source. The summary stays free-form grounded text: no text
  // similarity is attempted. Generic availability/provenance gating is left to the runtime.
  check: (p, sources) => {
    const problems: { code: string; path: string; msg: string }[] = [];
    const recorded = FACTS.entities.find((x) => x.id === p.entityId);
    if (!recorded) {
      problems.push({
        code: 'entity_unknown_id',
        path: 'entityId',
        msg: 'entity id is not in the recorded fact set',
      });
      return problems;
    }
    if (p.name !== recorded.name)
      problems.push({
        code: 'entity_name_mismatch',
        path: 'name',
        msg: 'name must equal the recorded canonical name',
      });
    if (p.kind !== recorded.kind)
      problems.push({
        code: 'entity_kind_mismatch',
        path: 'kind',
        msg: `kind must equal the recorded kind (${recorded.kind})`,
      });
    if (p.dates !== recorded.dates)
      problems.push({
        code: 'entity_dates_mismatch',
        path: 'dates',
        msg: 'dates must equal the recorded dates',
      });
    if (p.sourceRef !== recorded.sourceId)
      problems.push({
        code: 'entity_source_mismatch',
        path: 'sourceRef',
        msg: `sourceRef must equal the recorded source (${recorded.sourceId})`,
      });
    else if (sources.get(p.sourceRef)?.trust !== 'tool_fact')
      problems.push({
        code: 'entity_without_tool_source',
        path: 'sourceRef',
        msg: 'entity provenance needs a tool_fact source',
      });
    return problems;
  },
});

export const WorkGallery = defineComponent({
  type: 'WorkGallery',
  version: '0.1.0',
  description:
    'Works with maker, year, material and rights tier. Text cards until image rights are cleared.',
  useWhen: 'Show works for an entity or theme.',
  avoidWhen: 'No works in the fact set.',
  role: 'primary',
  children: 'none',
  actions: ['select', 'compare_add', 'save', 'open_detail'],
  props: (c) =>
    z.strictObject({
      title: c.label,
      works: z
        .array(
          z.strictObject({
            id: c.itemId,
            title: c.label,
            maker: c.label,
            year: z.number().int().min(1000).max(2100),
            material: c.label,
            tier: z.number().int().min(1).max(4),
            rightsLabel: c.label,
            sourceRef: c.sourceRef,
          }),
        )
        .min(1)
        .max(24),
    }),
  // F-03/PC-01: every row must equal the recorded work it names (tier, rights label, source) and cite a genuine
  // tool_fact source, so a restricted work cannot be relabelled to a more open tier (PC-07/PC-11).
  check: (p, sources) =>
    p.works.flatMap((w, i) => {
      const problems: { code: string; path: string; msg: string }[] = [];
      const recorded = FACTS.works.find((x) => x.id === w.id);
      if (!recorded) {
        problems.push({
          code: 'work_unknown_id',
          path: `works.${i}.id`,
          msg: 'work id is not in the recorded fact set',
        });
        return problems;
      }
      // SIE-203 (F-03/F-09): identity fields must equal the recorded work exactly (maker keeps its attribution qualifier).
      if (w.title !== recorded.title)
        problems.push({
          code: 'work_title_mismatch',
          path: `works.${i}.title`,
          msg: 'title must equal the recorded title',
        });
      if (w.maker !== recorded.maker)
        problems.push({
          code: 'work_maker_mismatch',
          path: `works.${i}.maker`,
          msg: 'maker must equal the recorded maker, including any attribution qualifier',
        });
      if (w.year !== recorded.year)
        problems.push({
          code: 'work_year_mismatch',
          path: `works.${i}.year`,
          msg: `year must equal the recorded year (${recorded.year})`,
        });
      if (w.material !== recorded.material)
        problems.push({
          code: 'work_material_mismatch',
          path: `works.${i}.material`,
          msg: 'material must equal the recorded material',
        });
      if (w.tier !== recorded.tier)
        problems.push({
          code: 'work_tier_mismatch',
          path: `works.${i}.tier`,
          msg: `tier must equal the recorded tier (${recorded.tier})`,
        });
      if (w.rightsLabel !== recorded.rightsLabel)
        problems.push({
          code: 'work_rights_label_mismatch',
          path: `works.${i}.rightsLabel`,
          msg: 'rightsLabel must equal the recorded rights label',
        });
      if (w.sourceRef !== recorded.sourceId)
        problems.push({
          code: 'work_source_mismatch',
          path: `works.${i}.sourceRef`,
          msg: `sourceRef must equal the recorded source (${recorded.sourceId})`,
        });
      else if (sources.get(w.sourceRef)?.trust !== 'tool_fact')
        problems.push({
          code: 'work_without_tool_source',
          path: `works.${i}.sourceRef`,
          msg: 'work rights provenance needs a tool_fact source',
        });
      return problems;
    }),
});

export const RelationList = defineComponent({
  type: 'RelationList',
  version: '0.1.0',
  description:
    'Relationships between entities, each labelled documented or thematic (text alternative to a graph).',
  useWhen: 'connect intent.',
  avoidWhen: 'No relationship records.',
  role: 'primary',
  children: 'none',
  actions: ['select'],
  props: (c) =>
    z.strictObject({
      title: c.label,
      relations: z
        .array(
          z.strictObject({
            id: c.itemId,
            from: c.label,
            to: c.label,
            label: c.label,
            kind: z.enum(['documented', 'thematic']),
            tier: z.enum(['VERIFIED', 'REPORTED']),
            sourceRef: c.sourceRef,
          }),
        )
        .max(24),
      emptyText: c.text.optional(),
    }),
  // F-06/PC-04: a "documented" link must rest on a deterministic tool fact, and every row must match the
  // recorded relation it names (kind, tier, source), so a thematic/REPORTED link cannot be relabelled.
  check: (p, sources) =>
    p.relations.flatMap((r, i) => {
      const problems: { code: string; path: string; msg: string }[] = [];
      if (r.kind === 'documented' && sources.get(r.sourceRef)?.trust !== 'tool_fact')
        problems.push({
          code: 'documented_without_tool_source',
          path: `relations.${i}`,
          msg: 'documented links need a tool_fact source',
        });
      const recorded = FACTS.relations.find((x) => x.id === r.id);
      if (!recorded) {
        problems.push({
          code: 'relation_unknown_id',
          path: `relations.${i}.id`,
          msg: 'relation id is not in the recorded fact set',
        });
        return problems;
      }
      if (r.kind !== recorded.kind)
        problems.push({
          code: 'relation_kind_mismatch',
          path: `relations.${i}.kind`,
          msg: `kind must equal the recorded kind (${recorded.kind})`,
        });
      if (r.tier !== recorded.tier)
        problems.push({
          code: 'relation_tier_mismatch',
          path: `relations.${i}.tier`,
          msg: `tier must equal the recorded tier (${recorded.tier})`,
        });
      if (r.sourceRef !== recorded.sourceId)
        problems.push({
          code: 'relation_source_mismatch',
          path: `relations.${i}.sourceRef`,
          msg: `sourceRef must equal the recorded source (${recorded.sourceId})`,
        });
      // SIE-200: displayed endpoints must be the recorded directional from/to, as the exact recorded entity ID or
      // its exact canonical name (the composer emits names). No identity is inferred from a label or normalised.
      for (const end of ['from', 'to'] as const) {
        const entity = FACTS.entities.find((x) => x.id === recorded[end]);
        if (!entity || (r[end] !== entity.id && r[end] !== entity.name))
          problems.push({
            code: `relation_${end}_mismatch`,
            path: `relations.${i}.${end}`,
            msg: `${end} must equal the recorded ${end} endpoint (exact id or canonical name)`,
          });
      }
      if (r.label !== recorded.label)
        problems.push({
          code: 'relation_label_mismatch',
          path: `relations.${i}.label`,
          msg: 'label must equal the recorded relation label',
        });
      return problems;
    }),
});

export const ExhibitionBoard = defineComponent({
  type: 'ExhibitionBoard',
  version: '0.1.0',
  description:
    'A curated exhibition: a theme and works, each with a rationale labelled documented, thematic or interpretation.',
  useWhen: 'curate or refine an exhibition.',
  avoidWhen: 'Fewer than two works.',
  role: 'primary',
  children: 'none',
  actions: ['refine', 'select'],
  props: (c) =>
    z.strictObject({
      theme: c.label,
      exhibits: z
        .array(
          z.strictObject({
            id: c.itemId,
            title: c.label,
            maker: c.label,
            year: z.number().int(),
            rationale: c.text,
            claimKind: z.enum(['documented', 'thematic', 'interpretation']),
            sourceRef: c.sourceRef,
          }),
        )
        .min(2)
        .max(12),
    }),
  // F-07/PC-05: every exhibit must resolve to one recorded work (exact id) and match its canonical title, maker,
  // year and source; a resolved, available source must be tool_fact. Repeated ids are rejected. Unresolved or
  // unavailable sources stay with the generic provenance gate. claimKind/rationale are not verified here.
  check: (p, sources) => {
    const problems: { code: string; path: string; msg: string }[] = [];
    const seen = new Set<string>();
    p.exhibits.forEach((e, i) => {
      if (seen.has(e.id))
        problems.push({
          code: 'exhibit_duplicate_id',
          path: `exhibits.${i}.id`,
          msg: 'exhibit id is repeated',
        });
      seen.add(e.id);
      const recorded = FACTS.works.find((x) => x.id === e.id);
      if (!recorded) {
        problems.push({
          code: 'exhibit_unknown_work',
          path: `exhibits.${i}.id`,
          msg: 'exhibit id is not a recorded work',
        });
        return;
      }
      if (e.title !== recorded.title)
        problems.push({
          code: 'exhibit_title_mismatch',
          path: `exhibits.${i}.title`,
          msg: 'title must equal the recorded work title',
        });
      if (e.maker !== recorded.maker)
        problems.push({
          code: 'exhibit_maker_mismatch',
          path: `exhibits.${i}.maker`,
          msg: 'maker must equal the recorded work maker',
        });
      if (e.year !== recorded.year)
        problems.push({
          code: 'exhibit_year_mismatch',
          path: `exhibits.${i}.year`,
          msg: `year must equal the recorded year (${recorded.year})`,
        });
      if (e.sourceRef !== recorded.sourceId)
        problems.push({
          code: 'exhibit_source_mismatch',
          path: `exhibits.${i}.sourceRef`,
          msg: `sourceRef must equal the recorded source (${recorded.sourceId})`,
        });
      else {
        const s = sources.get(e.sourceRef);
        if (s && s.availability === 'available' && s.trust !== 'tool_fact')
          problems.push({
            code: 'exhibit_without_tool_source',
            path: `exhibits.${i}.sourceRef`,
            msg: 'exhibit provenance needs a tool_fact source',
          });
      }
    });
    return problems;
  },
});

export const MOSAIC_EXTENSIONS = [EntityProfile, WorkGallery, RelationList, ExhibitionBoard];
export const mosaicRuntime = () =>
  createRuntime({
    extensions: MOSAIC_EXTENSIONS,
    internalRoute: /^\/mosaic(\/[a-z0-9-]{1,64}){0,4}$/,
  });

// ---------- deterministic tools over the fact set ----------

export const toSource = (sourceId: string): Source => {
  const s = FACTS.sources.find((x) => x.id === sourceId);
  if (!s) throw new Error(`Unknown fixture source ${sourceId}`);
  return {
    id: s.id,
    tool: 'mosaic_facts',
    title: `${s.title} (Phase 4 fixture, unverified)`,
    retrievedAt: `${s.retrievedAt}T00:00:00Z`,
    trust: 'tool_fact',
    availability: 'available',
  };
};

/** FE-01: an exact (trimmed, case-sensitive) primary ID or recorded alias wins; otherwise names, where several hits mean the request is ambiguous. */
export function findEntities(query: string): Entity[] {
  const token = query.trim();
  if (token) {
    const byIdentity = FACTS.entities.find(
      (e) => e.id.trim() === token || e.ids.some((a) => a.trim() === token),
    );
    if (byIdentity) return [byIdentity];
  }
  const q = normaliseName(query);
  if (!q) return [];
  const exact = FACTS.entities.filter((e) => matchEntity({ name: query }, { name: e.name }).match);
  if (exact.length) return exact;
  return FACTS.entities.filter(
    (e) => normaliseName(e.name).split(' ').includes(q) || normaliseName(e.name).includes(q),
  );
}

export const getEntity = (id: string) => FACTS.entities.find((e) => e.id === id) ?? null;
export const worksFor = (id: string) =>
  FACTS.works.filter((w) => w.makerId === id || w.groupId === id);
export const relationsFor = (id: string) =>
  FACTS.relations.filter((r) => r.from === id || r.to === id);

/** True only for an exact canonical entity ID: no trimming, no case folding, no label or alias fallback (findEntities resolves those). */
const isKnownEntityId = (id: string) => FACTS.entities.some((e) => e.id === id);

/**
 * Documented links only, in either direction. For two known entities an empty list is a sourced answer ("no documented
 * link"). An unknown canonical ID is not that answer, so it throws before any relation is filtered.
 */
export const documentedLinks = (a: string, b: string) => {
  const unknown = [a, b].filter((id) => !isKnownEntityId(id));
  if (unknown.length)
    throw new Error(
      `documentedLinks: unknown canonical entity ID ${unknown.map((id) => JSON.stringify(id)).join(', ')}; resolve names or aliases with findEntities first`,
    );
  return FACTS.relations.filter(
    (r) =>
      r.kind === 'documented' && ((r.from === a && r.to === b) || (r.from === b && r.to === a)),
  );
};

const KnownEntityId = z
  .string()
  .max(64)
  .refine(isKnownEntityId, { message: 'unknown canonical entity ID' });

export const TOOLS = {
  find_entities: {
    input: z.strictObject({ query: z.string().min(1).max(80) }),
    run: ({ query }: { query: string }) => findEntities(query),
  },
  get_entity: {
    input: z.strictObject({ id: z.string().max(64) }),
    run: ({ id }: { id: string }) => getEntity(id),
  },
  works_for: {
    input: z.strictObject({ id: z.string().max(64) }),
    run: ({ id }: { id: string }) => worksFor(id),
  },
  relations_for: {
    input: z.strictObject({ id: z.string().max(64) }),
    run: ({ id }: { id: string }) => relationsFor(id),
  },
  documented_links: {
    input: z.strictObject({ a: KnownEntityId, b: KnownEntityId }),
    run: ({ a, b }: { a: string; b: string }) => documentedLinks(a, b),
  },
} as const;
