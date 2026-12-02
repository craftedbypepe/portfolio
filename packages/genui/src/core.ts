// Core registry shared by every product (SF-08). Ported from the Stage A runtime slice and extended with
// SourceReference, AssumptionNote, LimitationNotice and the `disputed` tone (Shared plan, Habitat PC-03/04).
import { z } from 'zod';
import { LIMITS } from './limits.js';
import { defineComponent, type ComponentDefinition, type SourceLookup } from './registry.js';

const isToolFact = (sources: SourceLookup, ref: unknown) =>
  typeof ref === 'string' && sources.get(ref)?.trust === 'tool_fact';

const coerceNumber = (obj: Record<string, unknown>, key: string): boolean => {
  const v = obj[key];
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) {
    obj[key] = Number(v);
    return true;
  }
  return false;
};

const records = (v: unknown): Record<string, unknown>[] =>
  Array.isArray(v)
    ? v.filter((x): x is Record<string, unknown> => !!x && typeof x === 'object')
    : [];

export const TEXT_TONES = [
  'body',
  'lead',
  'caption',
  'fact',
  'interpretation',
  'disputed',
  'unavailable',
] as const;

export const Stack = defineComponent({
  type: 'Stack',
  version: '1.0.0',
  description: 'Layout container.',
  useWhen: 'Grouping two or more blocks.',
  avoidWhen: 'A single block.',
  role: 'layout',
  children: 'any',
  actions: [],
  props: (c) =>
    z.strictObject({ direction: z.enum(['vertical', 'horizontal']), label: c.label.optional() }),
});

export const Text = defineComponent({
  type: 'Text',
  version: '1.1.0',
  description: 'Plain text with an epistemic tone.',
  useWhen: 'Answers, explanations, unavailable-data notes.',
  avoidWhen: 'Structured facts better shown as Comparison or Timeline.',
  role: 'primary',
  children: 'none',
  actions: [],
  props: (c) =>
    z.strictObject({ text: c.text, tone: z.enum(TEXT_TONES), sourceRef: c.sourceRef.optional() }),
  // SF-05: "fact" is a claim about the world, so it must cite a deterministic tool result.
  check: (p, sources) =>
    p.tone === 'fact' && !isToolFact(sources, p.sourceRef)
      ? [
          {
            code: 'fact_without_tool_source',
            path: 'tone',
            msg: 'tone "fact" needs a tool_fact source',
          },
        ]
      : [],
  repair: (p, ctx) => {
    if (p['tone'] === 'fact' && !isToolFact(ctx, p['sourceRef'])) {
      p['tone'] = 'interpretation';
      return ['downgrade_fact_tone'];
    }
    return [];
  },
});

export const Card = defineComponent({
  type: 'Card',
  version: '1.0.0',
  description: 'Summary of one entity (a work, museum, vehicle, city or project).',
  useWhen: 'One entity.',
  avoidWhen: 'Many entities (use Gallery).',
  role: 'primary',
  children: 'none',
  actions: ['open_detail', 'select', 'save', 'compare_add', 'navigate_internal'],
  props: (c) =>
    z.strictObject({
      title: c.label,
      subtitle: c.label.optional(),
      body: c.text.optional(),
      image: c.image.optional(),
      sourceRef: c.sourceRef.optional(),
    }),
  repair: (p, ctx) => {
    const image = p['image'] as Record<string, unknown> | undefined;
    if (image && !ctx.isAllowedUrl(image['url'])) {
      delete p['image'];
      return ['drop_image_disallowed_url'];
    }
    return [];
  },
});

export const Gallery = defineComponent({
  type: 'Gallery',
  version: '1.0.0',
  description: 'Grid of images, each with rights metadata.',
  useWhen: 'Three or more visual items.',
  avoidWhen: 'No rights-cleared images.',
  role: 'primary',
  children: 'none',
  actions: ['open_detail', 'select', 'compare_add', 'save'],
  props: (c) =>
    z.strictObject({
      title: c.label,
      items: z
        .array(z.strictObject({ id: c.itemId, caption: c.label, image: c.image }))
        .min(1)
        .max(LIMITS.maxItems),
    }),
  repair: (p, ctx) => {
    const items = records(p['items']);
    const kept = items.filter((it) => {
      const image = it['image'] as Record<string, unknown> | undefined;
      return image && ctx.isAllowedUrl(image['url']) && image['rightsLabel'];
    });
    if (kept.length === items.length) return [];
    p['items'] = kept;
    return [`drop_gallery_items×${items.length - kept.length}`];
  },
});

export const Comparison = defineComponent({
  type: 'Comparison',
  version: '1.0.0',
  description: 'Table of two to four subjects across attributes.',
  useWhen: 'The user compares.',
  avoidWhen: 'A single subject.',
  role: 'primary',
  children: 'none',
  actions: ['refine', 'compare_add', 'select'],
  props: (c) =>
    z.strictObject({
      title: c.label,
      subjects: z
        .array(z.strictObject({ id: c.itemId, label: c.label }))
        .min(2)
        .max(4),
      rows: z
        .array(
          z.strictObject({
            attribute: c.label,
            values: z.array(
              z.strictObject({
                subjectId: c.itemId,
                value: c.label,
                kind: z.enum(['fact', 'interpretation', 'unknown']),
              }),
            ),
            sourceRef: c.sourceRef,
          }),
        )
        .min(1)
        .max(LIMITS.maxItems),
    }),
  check: (p, sources) =>
    p.rows.flatMap((row, r) =>
      row.values.some((v) => v.kind === 'fact') && !isToolFact(sources, row.sourceRef)
        ? [
            {
              code: 'fact_without_tool_source',
              path: `rows.${r}`,
              msg: 'fact values need a tool_fact source',
            },
          ]
        : [],
    ),
  repair: (p, ctx) => {
    let n = 0;
    for (const row of records(p['rows']))
      if (!isToolFact(ctx, row['sourceRef']))
        for (const v of records(row['values']))
          if (v['kind'] === 'fact') {
            v['kind'] = 'interpretation';
            n++;
          }
    return n ? [`downgrade_fact_values×${n}`] : [];
  },
});

export const Timeline = defineComponent({
  type: 'Timeline',
  version: '1.0.0',
  description: 'Dated sequence or itinerary.',
  useWhen: 'Chronology or schedule.',
  avoidWhen: 'Undated items.',
  role: 'primary',
  children: 'none',
  actions: ['open_detail', 'refine', 'select'],
  props: (c) =>
    z.strictObject({
      title: c.label,
      events: z
        .array(
          z.strictObject({
            id: c.itemId,
            // ISO year, year-month, date, or HH:MM for itineraries. Circa dates are shown as ranges by the app.
            date: z.string().regex(/^(\d{4}(-\d{2}(-\d{2})?)?|\d{2}:\d{2})$/),
            label: c.label,
            detail: c.text.optional(),
            sourceRef: c.sourceRef,
          }),
        )
        .min(1)
        .max(LIMITS.maxItems),
    }),
});

export const MapPlaceholder = defineComponent({
  type: 'MapPlaceholder',
  version: '0.1.0',
  description: 'Map with markers; the map renderer is chosen per product.',
  useWhen: 'Geography matters.',
  avoidWhen: 'No coordinates from tools.',
  role: 'primary',
  children: 'none',
  actions: ['select', 'open_detail'],
  props: (c) =>
    z.strictObject({
      title: c.label,
      markers: z
        .array(
          z.strictObject({
            id: c.itemId,
            label: c.label,
            lat: z.number().min(-90).max(90),
            lon: z.number().min(-180).max(180),
            sourceRef: c.sourceRef,
          }),
        )
        .min(1)
        .max(LIMITS.maxItems),
      textAlternative: c.text,
    }),
  repair: (p) =>
    records(p['markers']).flatMap((m) =>
      ['lat', 'lon'].filter((k) => coerceNumber(m, k)).map(() => 'coerce_number'),
    ),
});

export const Chart = defineComponent({
  type: 'Chart',
  version: '1.0.0',
  description: 'Bar or line chart from tool data.',
  useWhen: 'Numeric comparison or trend.',
  avoidWhen: 'Fewer than three numbers (use Text or Comparison).',
  role: 'primary',
  children: 'none',
  actions: ['refine'],
  props: (c) =>
    z.strictObject({
      title: c.label,
      kind: z.enum(['bar', 'line']),
      unit: c.label,
      series: z
        .array(
          z.strictObject({
            label: c.label,
            points: z
              .array(z.strictObject({ x: c.label, y: z.number().finite() }))
              .min(1)
              .max(LIMITS.maxItems),
          }),
        )
        .min(1)
        .max(4),
      sourceRef: c.sourceRef,
      textAlternative: c.text,
    }),
  repair: (p) =>
    records(p['series']).flatMap((s) =>
      records(s['points'])
        .filter((pt) => coerceNumber(pt, 'y'))
        .map(() => 'coerce_number'),
    ),
});

export const Clarify = defineComponent({
  type: 'Clarify',
  version: '1.0.0',
  description: 'One clarifying question with two to five options.',
  useWhen: 'The request has materially different readings.',
  avoidWhen: 'The intent is clear, or a low-risk assumption will do (use AssumptionNote).',
  role: 'primary',
  children: 'none',
  actions: ['clarify_answer'],
  props: (c) =>
    z.strictObject({
      question: c.label,
      options: z
        .array(z.strictObject({ id: c.itemId, label: c.label }))
        .min(2)
        .max(5),
      allowFreeText: z.boolean(),
    }),
});

export const SourceReference = defineComponent({
  type: 'SourceReference',
  version: '1.0.0',
  description: 'Points at one source behind the facts on screen.',
  useWhen: 'A claim needs its source shown inline.',
  avoidWhen: 'The source has no value for the claim (null or gap).',
  role: 'support',
  children: 'none',
  actions: ['open_detail'],
  props: (c) => z.strictObject({ sourceRef: c.sourceRef, label: c.label.optional() }),
});

export const AssumptionNote = defineComponent({
  type: 'AssumptionNote',
  version: '1.0.0',
  description: 'States a low-risk assumption the system made, so the user can correct it.',
  useWhen: 'Ambiguity is low-risk and reversible.',
  avoidWhen: 'Readings differ materially (use Clarify).',
  role: 'support',
  children: 'none',
  actions: ['refine'],
  props: (c) => z.strictObject({ text: c.text, field: c.label.optional() }),
});

export const LimitationNotice = defineComponent({
  type: 'LimitationNotice',
  version: '1.0.0',
  description: 'Says honestly that a request is out of scope and offers supported alternatives.',
  useWhen: 'Unsupported intent (bookings, generation, unrelated questions).',
  avoidWhen: 'The request is supported.',
  role: 'primary',
  children: 'none',
  actions: ['clarify_answer'],
  props: (c) =>
    z.strictObject({
      text: c.text,
      alternatives: z
        .array(z.strictObject({ id: c.itemId, label: c.label }))
        .max(5)
        .optional(),
    }),
});

export const CORE_COMPONENTS: readonly ComponentDefinition[] = [
  Stack,
  Text,
  Card,
  Gallery,
  Comparison,
  Timeline,
  MapPlaceholder,
  Chart,
  Clarify,
  SourceReference,
  AssumptionNote,
  LimitationNotice,
];
