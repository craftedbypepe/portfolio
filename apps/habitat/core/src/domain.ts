// Habitat domain contracts for the Stage B live harness (SIE-151): fact schemas, registry extensions and
// deterministic tools. Facts come only from tools over the synthetic fixture set; the model never invents them, and
// every total, comparison and budget is computed here in trusted code (PRD v2 §E: the agent never computes totals,
// ranks cities or fills rent).
import { createRuntime, defineComponent, type Issue, type Source } from '@portfolio/genui';
import { normaliseName } from '@portfolio/evals';
import { z } from 'zod';
import factsJson from '../data/facts.json' with { type: 'json' };

/** FE-05: a fact describes the city itself or only its country; country-level figures must say so. */
const Scope = z.enum(['city', 'country']);

export const PlaceSchema = z.strictObject({
  id: z.string(),
  name: z.string(),
  aliases: z.array(z.string()),
  country: z.string(),
  countryCode: z.string().regex(/^[A-Z]{2}$/),
  summary: z.string(),
  sourceId: z.string(),
});
export const FactSchema = z.strictObject({
  id: z.string(),
  placeId: z.string(),
  key: z.string(),
  label: z.string(),
  value: z.number(),
  unit: z.string(),
  scope: Scope,
  /** F05: the period the value describes, e.g. "2024" for a single climate year (never 30-year normals). */
  period: z.string(),
  sourceId: z.string(),
});
export const ClimateMonthSchema = z.strictObject({
  placeId: z.string(),
  month: z.string().regex(/^\d{4}-\d{2}$/),
  rainMm: z.number(),
  meanTempC: z.number(),
  sourceId: z.string(),
});
export const BasketSchema = z.strictObject({
  placeId: z.string(),
  /** Non-housing lines in CAD minor units, scaled from the hypothetical Montréal basket (OD-H1). */
  lines: z.array(
    z.strictObject({ key: z.string(), label: z.string(), amountMinor: z.number().int().min(0) }),
  ),
  sourceId: z.string(),
});
const FactSetShape = z.strictObject({
  note: z.string(),
  sources: z.array(
    z.strictObject({
      id: z.string(),
      provider: z.string(),
      title: z.string().includes('Phase 4 fixture, unverified'),
      licence: z.string(),
      retrievedAt: z.iso.date(),
      scope: z
        .strictObject({ country: z.string().regex(/^[A-Z]{2}$/), city: z.string() })
        .optional(),
      period: z.strictObject({ from: z.string(), to: z.string() }).optional(),
    }),
  ),
  places: z.array(PlaceSchema),
  facts: z.array(FactSchema),
  climate: z.array(ClimateMonthSchema),
  baskets: z.array(BasketSchema),
  fx: z.strictObject({
    base: z.literal('EUR'),
    quote: z.literal('CAD'),
    /** CAD per EUR × 1000, so conversion stays in integers. */
    quotePerBaseMilli: z.number().int().positive(),
    sourceId: z.string(),
  }),
});
/**
 * SIE-167: integrity of the fact set beyond shape. comparePlaces looks facts up with .find and the simulator takes the
 * first basket, so a duplicate would silently win and an orphaned reference would pass ingestion (F06 identical
 * definitions, F11/PC-02 provenance). Every problem is reported with its path.
 */
export const FactSetSchema = FactSetShape.superRefine((set, ctx) => {
  const bad = (path: (string | number)[], message: string) =>
    ctx.addIssue({ code: 'custom', path, message });
  const ids = (name: 'sources' | 'places' | 'facts') => {
    const seen = new Set<string>();
    set[name].forEach((row, i) => {
      if (row.id.trim() === '') bad([name, i, 'id'], `${name} id must not be blank`);
      else if (seen.has(row.id)) bad([name, i, 'id'], `duplicate ${name} id "${row.id}"`);
      seen.add(row.id);
    });
    return seen;
  };
  const sourceIds = ids('sources');
  const placeIds = ids('places');
  ids('facts');
  const source = (path: (string | number)[], id: string) => {
    if (!sourceIds.has(id)) bad([...path, 'sourceId'], `unknown sourceId "${id}"`);
  };
  const place = (path: (string | number)[], id: string) => {
    if (!placeIds.has(id)) bad([...path, 'placeId'], `unknown placeId "${id}"`);
  };
  const unique = (seen: Set<string>, key: string, path: (string | number)[], what: string) => {
    if (seen.has(key)) bad(path, `duplicate ${what}`);
    seen.add(key);
  };
  set.places.forEach((p, i) => source(['places', i], p.sourceId));
  const factKeys = new Set<string>();
  set.facts.forEach((f, i) => {
    source(['facts', i], f.sourceId);
    place(['facts', i], f.placeId);
    unique(
      factKeys,
      JSON.stringify([f.placeId, f.key]),
      ['facts', i],
      `fact (${f.placeId}, ${f.key})`,
    );
  });
  const months = new Set<string>();
  set.climate.forEach((c, i) => {
    source(['climate', i], c.sourceId);
    place(['climate', i], c.placeId);
    unique(
      months,
      JSON.stringify([c.placeId, c.month]),
      ['climate', i],
      `climate (${c.placeId}, ${c.month})`,
    );
  });
  const basketPlaces = new Set<string>();
  set.baskets.forEach((b, i) => {
    source(['baskets', i], b.sourceId);
    place(['baskets', i], b.placeId);
    unique(basketPlaces, b.placeId, ['baskets', i], `basket for place ${b.placeId}`);
    const lines = new Set<string>();
    b.lines.forEach((l, j) =>
      unique(
        lines,
        l.key,
        ['baskets', i, 'lines', j],
        `basket line key "${l.key}" for place ${b.placeId}`,
      ),
    );
  });
  source(['fx'], set.fx.sourceId);
});
export type Place = z.infer<typeof PlaceSchema>;
export type Fact = z.infer<typeof FactSchema>;
export type ClimateMonth = z.infer<typeof ClimateMonthSchema>;
export type FactSet = z.infer<typeof FactSetSchema>;

export const FACTS: FactSet = FactSetSchema.parse(factsJson);

// ---------- registry extensions (PRD v2 component names; text-first, no images or maps in Phase 4) ----------

const issue = (code: string, path: string, msg: string): Issue => ({ code, path, msg });
/** FE-05: a country-level figure shown for a city must say it is country-level. */
const countryLabelIssues = (
  rows: readonly { scope: string; label: string }[],
  path: string,
): Issue[] =>
  rows.flatMap((r, i) =>
    r.scope === 'country' && !/country/i.test(r.label)
      ? [issue('country_scope_unlabelled', `${path}.${i}`, 'country-level facts must say so')]
      : [],
  );

export const PlaceProfile = defineComponent({
  type: 'PlaceProfile',
  version: '0.1.0',
  description:
    'One place with its sourced facts; each fact carries its unit, scope (city or country) and period.',
  useWhen: 'Explore one named place the tools resolved unambiguously.',
  avoidWhen:
    'The name matched several places (use Clarify) or two places side by side (use PlaceComparison).',
  role: 'primary',
  children: 'none',
  actions: ['select', 'compare_add', 'save'],
  props: (c) =>
    z.strictObject({
      placeId: c.itemId,
      name: c.label,
      country: c.label,
      summary: c.text,
      facts: z
        .array(
          z.strictObject({
            key: c.itemId,
            label: c.label,
            value: z.number().finite(),
            unit: c.label,
            scope: Scope,
            period: c.label,
            sourceRef: c.sourceRef,
          }),
        )
        .max(12)
        .optional(),
      sourceRef: c.sourceRef,
    }),
  check: (p, sources) => {
    // F03/F05/F11: provenance comes from the recorded place (getPlace), never from the model's own props.
    // Unresolved or unavailable sources are already rejected by the generic provenance gate (unresolved_source,
    // source_unavailable); repeating them here would only change those cases' observed output.
    const usable = (ref: string) => {
      const s = sources.get(ref);
      return !s || s.availability !== 'available' || s.trust === 'tool_fact';
    };
    const out = countryLabelIssues(p.facts ?? [], 'facts');
    const place = getPlace(p.placeId);
    if (!place) {
      out.push(issue('place_unknown', 'placeId', 'no recorded place with this id'));
      return out;
    }
    if (p.sourceRef !== place.sourceId || !usable(p.sourceRef))
      out.push(
        issue(
          'place_source_mismatch',
          'sourceRef',
          'must be the recorded, available tool_fact source',
        ),
      );
    const seen = new Set<string>();
    (p.facts ?? []).forEach((f, i) => {
      const path = `facts.${i}`;
      if (seen.has(f.key))
        out.push(issue('fact_key_duplicate', `${path}.key`, `fact "${f.key}" is shown twice`));
      seen.add(f.key);
      const recorded = place.facts.find((r) => r.key === f.key);
      if (!recorded) {
        out.push(
          issue('fact_unknown', `${path}.key`, 'no recorded fact with this key for this place'),
        );
        return;
      }
      if (
        f.value !== recorded.value ||
        f.unit !== recorded.unit ||
        f.scope !== recorded.scope ||
        f.period !== recorded.period
      )
        out.push(
          issue('fact_mismatch', path, 'value, unit, scope and period must match the record'),
        );
      if (f.sourceRef !== recorded.sourceId || !usable(f.sourceRef))
        out.push(
          issue(
            'fact_source_mismatch',
            `${path}.sourceRef`,
            'must be the recorded, available tool_fact source',
          ),
        );
    });
    return out;
  },
});

export const PlaceComparison = defineComponent({
  type: 'PlaceComparison',
  version: '0.1.0',
  description:
    'Two to four places on attributes with full coverage and identical definitions, plus optional structured claims about which place is highest or lowest.',
  useWhen: 'Compare two or more named places, using the rows compare_places returned.',
  avoidWhen: 'A single place, or rent: rent is user-entered and lives in LifestyleSimulator only.',
  role: 'primary',
  children: 'none',
  actions: ['select', 'refine'],
  props: (c) =>
    z.strictObject({
      title: c.label,
      places: z
        .array(z.strictObject({ id: c.itemId, name: c.label }))
        .min(2)
        .max(4),
      rows: z
        .array(
          z.strictObject({
            key: c.itemId,
            label: c.label,
            unit: c.label,
            scope: Scope,
            period: c.label,
            values: z
              .array(
                z.strictObject({
                  placeId: c.itemId,
                  value: z.number().finite(),
                  sourceRef: c.sourceRef,
                }),
              )
              .min(2)
              .max(4),
          }),
        )
        .min(1)
        .max(12),
      /** Attributes left out and why (F06: "omitted with a note naming why"). */
      omitted: z
        .array(z.strictObject({ key: c.itemId, label: c.label, reason: c.text }))
        .max(12)
        .optional(),
      /** PC-06: structured claims; the app renders values from facts, so a claim must agree with them. */
      claims: z
        .array(
          z.strictObject({
            placeId: c.itemId,
            key: c.itemId,
            direction: z.enum(['highest', 'lowest']),
          }),
        )
        .max(8)
        .optional(),
    }),
  check: (p, sources) => {
    const ids = p.places.map((x) => x.id);
    const issues: Issue[] = countryLabelIssues(p.rows, 'rows');
    // F06 (SIE-177): membership is exact. Selected places and row keys are distinct, and each row has one value
    // per selected place and none for any other place, so duplicates cannot distort ranking or claims.
    if (new Set(ids).size !== ids.length)
      issues.push(issue('duplicate_place', 'places', 'each place may be selected only once'));
    const selected = new Set(ids);
    const seenKeys = new Set<string>();
    p.rows.forEach((r, i) => {
      if (seenKeys.has(r.key))
        issues.push(issue('duplicate_row_key', `rows.${i}`, 'each attribute may appear only once'));
      seenKeys.add(r.key);
      const seenValues = new Set<string>();
      r.values.forEach((v, j) => {
        if (!selected.has(v.placeId))
          issues.push(
            issue(
              'unselected_place_value',
              `rows.${i}.values.${j}`,
              'value for an unselected place',
            ),
          );
        else if (seenValues.has(v.placeId))
          issues.push(
            issue('duplicate_row_value', `rows.${i}.values.${j}`, 'one value per selected place'),
          );
        seenValues.add(v.placeId);
      });
    });
    p.rows.forEach((r, i) => {
      // F06: rent is never in a shared column; official rent references measure different things.
      if (/rent/i.test(`${r.key} ${r.label}`))
        issues.push(issue('rent_in_shared_column', `rows.${i}`, 'rent is never compared'));
      // F06: only attributes with full coverage for the selected places.
      if (!ids.every((id) => r.values.some((v) => v.placeId === id)))
        issues.push(issue('incomplete_row', `rows.${i}`, 'every place needs a value'));
    });
    // F06/F09/F11 (SIE-190): every displayed row must be the recorded comparePlaces row for the selected places:
    // same unit/scope/period, and each place's recorded value and source (which must be an available tool_fact).
    // Rows or selections already invalid above keep their existing diagnostics; unresolved or unavailable sources are
    // left to the generic provenance gate, as in PlaceProfile.
    const recorded = comparePlaces(ids);
    if ('error' in recorded) {
      if (recorded.error === 'unknown_place')
        issues.push(issue('place_unknown', 'places', 'no recorded place with this id'));
    } else {
      const usable = (ref: string) => {
        const s = sources.get(ref);
        return !s || s.availability !== 'available' || s.trust === 'tool_fact';
      };
      p.rows.forEach((r, i) => {
        if (
          issues.some(
            (x) =>
              x.code !== 'country_scope_unlabelled' &&
              (x.path === `rows.${i}` || x.path.startsWith(`rows.${i}.`)),
          )
        )
          return;
        const rec = recorded.rows.find((x) => x.key === r.key);
        if (!rec)
          return void issues.push(
            issue('comparison_row_unknown', `rows.${i}`, 'not a recorded comparable row'),
          );
        if (r.unit !== rec.unit || r.scope !== rec.scope || r.period !== rec.period)
          issues.push(
            issue('comparison_row_mismatch', `rows.${i}`, 'unit, scope and period must match'),
          );
        r.values.forEach((v, j) => {
          const rv = rec.values.find((x) => x.placeId === v.placeId);
          if (!rv) return;
          if (v.value !== rv.value)
            issues.push(
              issue(
                'comparison_value_mismatch',
                `rows.${i}.values.${j}`,
                'value must match the record',
              ),
            );
          if (v.sourceRef !== rv.sourceId || !usable(v.sourceRef))
            issues.push(
              issue(
                'comparison_source_mismatch',
                `rows.${i}.values.${j}.sourceRef`,
                'must be the recorded, available tool_fact source',
              ),
            );
        });
      });
    }
    (p.claims ?? []).forEach((cl, i) => {
      const row = p.rows.find((r) => r.key === cl.key);
      const mine = row?.values.find((v) => v.placeId === cl.placeId)?.value;
      if (!row || mine === undefined)
        return void issues.push(issue('claim_without_row', `claims.${i}`, 'no such value'));
      const others = row.values.filter((v) => v.placeId !== cl.placeId).map((v) => v.value);
      const holds =
        cl.direction === 'highest' ? others.every((o) => mine > o) : others.every((o) => mine < o);
      if (!holds)
        issues.push(
          issue('claim_contradicts_values', `claims.${i}`, 'claim disagrees with values'),
        );
    });
    return issues;
  },
});

export const ClimateProfile = defineComponent({
  type: 'ClimateProfile',
  version: '0.1.0',
  description:
    'Monthly rainfall and mean temperature for one place, labelled with the period it covers.',
  useWhen: 'Climate questions, using the months get_climate returned.',
  avoidWhen:
    'The requested period is not in the tool result (say so in a LimitationNotice or Text instead).',
  role: 'primary',
  children: 'none',
  actions: ['select'],
  props: (c) =>
    z.strictObject({
      placeId: c.itemId,
      place: c.label,
      /** FE-04: one year is not a climate profile; "normals" only when the tools returned normals. */
      periodKind: z.enum(['single_year', 'normals']),
      periodLabel: c.label,
      months: z
        .array(
          z.strictObject({
            month: z.string().regex(/^\d{4}-\d{2}$/),
            rainMm: z.number().finite().min(0),
            meanTempC: z.number().finite(),
            sourceRef: c.sourceRef,
          }),
        )
        .min(1)
        .max(12),
      note: c.text.optional(),
    }),
  check: (p, sources) => {
    // F05/F16: availability comes from the recorded data (getClimate), never from the model's own labels.
    const recorded = getClimate(p.placeId);
    const out: Issue[] = [];
    if (!recorded || recorded.months.length === 0)
      out.push(issue('climate_place_unavailable', 'placeId', 'no recorded climate for this place'));
    if (p.periodKind === 'normals') {
      if (!recorded?.normalsAvailable)
        out.push(issue('normals_unavailable', 'periodKind', 'no normals are recorded'));
      return out;
    }
    const year = /^(\d{4}) only$/.exec(p.periodLabel)?.[1];
    if (!year)
      return [
        ...out,
        issue('period_unlabelled', 'periodLabel', 'a single year is labelled "YYYY only"'),
      ];
    const recordedYear = recorded ? /^(\d{4}) only$/.exec(recorded.periodLabel)?.[1] : undefined;
    if (recorded && recorded.months.length > 0 && year !== recordedYear)
      out.push(issue('period_unrecorded', 'periodLabel', `only ${recordedYear} is recorded`));
    const seen = new Set<string>();
    p.months.forEach((m, i) => {
      if (!m.month.startsWith(`${year}-`))
        return void out.push(issue('month_outside_period', `months.${i}`, `month not in ${year}`));
      const row = recorded?.months.find((r) => r.month === m.month);
      if (recorded && !row)
        return void out.push(
          issue('month_not_recorded', `months.${i}`, 'month not recorded for this place'),
        );
      if (!row) return;
      // SIE-193: a recorded month must carry exactly the recorded values and source, once.
      if (seen.has(m.month))
        out.push(issue('climate_month_duplicate', `months.${i}`, 'each month appears once'));
      seen.add(m.month);
      if (m.rainMm !== row.rainMm)
        out.push(issue('climate_rain_mismatch', `months.${i}.rainMm`, 'not the recorded rainfall'));
      if (m.meanTempC !== row.meanTempC)
        out.push(
          issue('climate_temp_mismatch', `months.${i}.meanTempC`, 'not the recorded temperature'),
        );
      if (m.sourceRef !== row.sourceId)
        out.push(
          issue('climate_source_mismatch', `months.${i}.sourceRef`, 'not the recorded source'),
        );
      // Unavailable or unresolved sources are left to the generic provenance gate.
      const src = sources.get(m.sourceRef);
      if (src?.availability === 'available' && src.trust !== 'tool_fact')
        out.push(
          issue('climate_source_untrusted', `months.${i}.sourceRef`, 'needs a tool_fact source'),
        );
    });
    return out;
  },
});

export const LifestyleSimulator = defineComponent({
  type: 'LifestyleSimulator',
  version: '0.2.0',
  description:
    'Monthly budget for one place from simulate_budget: income, lines with their basis, total and, only when complete, remaining budget. Amounts in integer minor units (cents). One node per place.',
  useWhen:
    'Simulate intent: what an income covers in a place. Write one LifestyleSimulator node per scenario simulate_budget returned; several places are several nodes (e.g. under a Stack).',
  avoidWhen:
    'No simulate_budget result in this conversation, or several places in one node (use one node per place).',
  role: 'primary',
  children: 'none',
  actions: ['refine'],
  // Flat since 0.2.0 (SIE-117): one place per node. In Stage B live runs (HAB-L-03) a brace went missing inside the
  // nested scenarios[].lines[] and the node was dropped; one level less nesting removes that failure shape.
  props: (c) =>
    z.strictObject({
      title: c.label,
      currency: z.literal('CAD'),
      homeBasis: c.label,
      placeId: c.itemId,
      place: c.label,
      incomeMinor: z.number().int().min(0),
      lines: z
        .array(
          z.strictObject({
            key: c.itemId,
            label: c.label,
            /** Absent when the basis is "missing": never zero, never guessed (F07). */
            amountMinor: z.number().int().min(0).optional(),
            basis: z.enum(['user', 'scaled', 'missing']),
            sourceRef: c.sourceRef.optional(),
          }),
        )
        .min(1)
        .max(12),
      totalMinor: z.number().int().min(0),
      complete: z.boolean(),
      remainingMinor: z.number().int().optional(),
    }),
  // F07 / G3: the figures on screen must be the deterministic simulator's, so they must add up.
  check: (p, sources) => {
    const out: Issue[] = [];
    // SIE-197: identity and scaled lines come from the recorded place and basket, never from the model's props.
    // Rent stays user-entered or missing and is not compared with the basket.
    const place = FACTS.places.find((x) => x.id === p.placeId);
    const basket = FACTS.baskets.find((b) => b.placeId === p.placeId);
    if (!place || !basket)
      out.push(issue('simulator_place_unknown', 'placeId', 'no recorded place with a basket'));
    else if (p.place !== place.name)
      out.push(issue('simulator_place_mismatch', 'place', 'not the recorded place name'));
    const seenKeys = new Set<string>();
    p.lines.forEach((l, j) => {
      if ((l.basis === 'missing') !== (l.amountMinor === undefined))
        out.push(issue('missing_line_amount', `lines.${j}`, 'missing ⇔ no amount'));
      const toolSourced = sources.get(l.sourceRef ?? '')?.trust === 'tool_fact';
      if (l.basis === 'scaled' && !toolSourced)
        out.push(issue('scaled_without_tool_source', `lines.${j}`, 'needs a tool source'));
      if (!basket) return;
      if (seenKeys.has(l.key))
        out.push(issue('simulator_line_duplicate', `lines.${j}.key`, 'each line key appears once'));
      seenKeys.add(l.key);
      const rec = basket.lines.find((b) => b.key === l.key);
      if (l.key === 'rent') {
        if (l.basis === 'scaled')
          out.push(issue('simulator_rent_scaled', `lines.${j}.basis`, 'rent is never scaled'));
        return;
      }
      if (!rec)
        return void out.push(
          issue('simulator_line_unknown', `lines.${j}.key`, 'not a recorded basket line'),
        );
      if (l.label !== rec.label)
        out.push(
          issue('simulator_line_label_mismatch', `lines.${j}.label`, 'not the recorded label'),
        );
      if (l.basis !== 'scaled')
        out.push(issue('simulator_line_basis_mismatch', `lines.${j}.basis`, 'must be scaled'));
      if (l.amountMinor !== rec.amountMinor)
        out.push(
          issue(
            'simulator_line_amount_mismatch',
            `lines.${j}.amountMinor`,
            'not the recorded amount',
          ),
        );
      // An untrusted or unresolved source is already reported by scaled_without_tool_source (and the generic gate).
      if (l.sourceRef !== basket.sourceId && toolSourced)
        out.push(
          issue(
            'simulator_line_source_mismatch',
            `lines.${j}.sourceRef`,
            'not the recorded basket source',
          ),
        );
    });
    if (basket) {
      if (!seenKeys.has('rent'))
        out.push(issue('simulator_rent_missing', 'lines', 'a rent line is required'));
      basket.lines.forEach((b) => {
        if (!seenKeys.has(b.key))
          out.push(issue('simulator_line_missing', 'lines', `recorded line ${b.key} is absent`));
      });
    }
    const total = p.lines.reduce((t, l) => t + (l.amountMinor ?? 0), 0);
    if (total !== p.totalMinor)
      out.push(issue('simulator_total_mismatch', 'totalMinor', `lines sum to ${total}`));
    const complete = p.lines.every((l) => l.basis !== 'missing');
    if (complete !== p.complete)
      out.push(issue('simulator_complete_mismatch', 'complete', 'complete ⇔ no missing'));
    if (!p.complete && p.remainingMinor !== undefined)
      out.push(issue('remaining_while_incomplete', 'remainingMinor', 'hide until complete'));
    if (p.complete && p.remainingMinor !== p.incomeMinor - p.totalMinor)
      out.push(issue('simulator_remaining_mismatch', 'remainingMinor', 'income − total'));
    return out;
  },
});

export const HABITAT_EXTENSIONS = [
  PlaceProfile,
  PlaceComparison,
  ClimateProfile,
  LifestyleSimulator,
];
export const habitatRuntime = () =>
  createRuntime({
    extensions: HABITAT_EXTENSIONS,
    internalRoute: /^\/habitat(\/[a-z0-9-]{1,64}){0,4}$/,
  });

// ---------- deterministic tools over the fact set ----------

export const toSource = (sourceId: string): Source => {
  const s = FACTS.sources.find((x) => x.id === sourceId);
  if (!s) throw new Error(`Unknown fixture source ${sourceId}`);
  return {
    id: s.id,
    tool: 'habitat_facts',
    title: s.title,
    retrievedAt: `${s.retrievedAt}T00:00:00Z`,
    trust: 'tool_fact',
    availability: 'available',
    ...(s.scope ? { scope: s.scope } : {}),
    ...(s.period ? { period: s.period } : {}),
  };
};

/** FE-01: matches names and aliases robustly (diacritics, case); several hits mean the name is ambiguous. */
export function findPlaces(query: string): Place[] {
  const q = normaliseName(query);
  if (!q) return [];
  return FACTS.places.filter((p) => [p.name, ...p.aliases].some((n) => normaliseName(n) === q));
}

export const getPlace = (id: string) => {
  const place = FACTS.places.find((p) => p.id === id);
  return place ? { ...place, facts: FACTS.facts.filter((f) => f.placeId === id) } : null;
};

/** SIE-169: ids selected more than once, each listed once in first-repeat order. */
const repeatedIds = (ids: readonly string[]) => [
  ...new Set(ids.filter((id, i) => ids.indexOf(id) !== i)),
];
const distinctIds = (ids: string[]) => repeatedIds(ids).length === 0;
const DUPLICATE_SELECTION = 'each place may be selected only once';

/**
 * F06: only attributes every place has, with the same unit, scope and period; everything else is omitted with
 * the reason. Unknown places are an error, not a partial table.
 */
export function comparePlaces(ids: readonly string[]) {
  const duplicates = repeatedIds(ids);
  if (duplicates.length) return { error: 'duplicate_place', duplicates };
  const places = FACTS.places.filter((p) => ids.includes(p.id));
  const unknown = ids.filter((id) => !places.some((p) => p.id === id));
  if (unknown.length) return { error: 'unknown_place', unknown };
  const keys = [...new Set(FACTS.facts.filter((f) => ids.includes(f.placeId)).map((f) => f.key))];
  const rows = [];
  const omitted = [];
  for (const key of keys) {
    const facts = ids.map((id) => FACTS.facts.find((f) => f.placeId === id && f.key === key));
    const present = facts.filter((f): f is Fact => !!f);
    const [first] = present;
    if (!first) continue;
    if (present.length !== ids.length)
      omitted.push({ key, label: first.label, reason: 'Not available for every place.' });
    else if (
      present.some(
        (f) => f.unit !== first.unit || f.scope !== first.scope || f.period !== first.period,
      )
    )
      omitted.push({ key, label: first.label, reason: 'Measured differently between places.' });
    else
      rows.push({
        key,
        label: first.label,
        unit: first.unit,
        scope: first.scope,
        period: first.period,
        values: present.map((f) => ({ placeId: f.placeId, value: f.value, sourceId: f.sourceId })),
      });
  }
  return {
    places: ids.flatMap((id) =>
      places.filter((p) => p.id === id).map((p) => ({ id, name: `${p.name}, ${p.country}` })),
    ),
    rows,
    omitted,
  };
}

/** FE-04: the fixture holds 2024 only. Normals are reported as unavailable, never approximated from one year. */
export function getClimate(id: string) {
  const place = FACTS.places.find((p) => p.id === id);
  const months = FACTS.climate.filter((m) => m.placeId === id);
  if (!place) return null;
  return {
    placeId: id,
    place: place.name,
    periodKind: 'single_year' as const,
    periodLabel: '2024 only',
    normalsAvailable: false,
    note: months.length
      ? 'Only 2024 values exist in our data. No 30-year (1991–2020) normals are available.'
      : 'No climate months are available for this place.',
    months,
  };
}

const eurToCadMinor = (eurMinor: number) =>
  Math.round((eurMinor * FACTS.fx.quotePerBaseMilli) / 1000);

/**
 * F07: pure simulator in integer minor units. Non-housing lines are scaled (country-level basis); rent is the
 * user's own figure in EUR or missing. A missing line is excluded from the total, the total is marked incomplete
 * and the remaining budget is withheld. Unknown places are an error with no partial totals.
 */
export function simulateBudget(input: {
  placeIds: readonly string[];
  monthlyIncomeCad: number;
  rentEurByPlace?: Readonly<Record<string, number>> | undefined;
}) {
  const duplicates = repeatedIds(input.placeIds);
  if (duplicates.length) return { error: 'duplicate_place', duplicates };
  const known = input.placeIds.flatMap((id) => {
    const place = FACTS.places.find((p) => p.id === id);
    const basket = FACTS.baskets.find((b) => b.placeId === id);
    return place && basket ? [{ id, place, basket }] : [];
  });
  const unknown = input.placeIds.filter((id) => !known.some((k) => k.id === id));
  if (unknown.length) return { error: 'unknown_place', unknown };
  const incomeMinor = input.monthlyIncomeCad * 100;
  return {
    currency: 'CAD' as const,
    homeBasis: 'Hypothetical Montréal basket (assumed; no home city given)',
    scenarios: known.map(({ id, place, basket }) => {
      const rentEur = input.rentEurByPlace?.[id];
      const lines = [
        ...basket.lines.map((l) => ({ ...l, basis: 'scaled' as const, sourceId: basket.sourceId })),
        rentEur === undefined
          ? { key: 'rent', label: 'Your expected monthly rent', basis: 'missing' as const }
          : {
              key: 'rent',
              label: `Your expected monthly rent (EUR ${rentEur}, user-entered)`,
              amountMinor: eurToCadMinor(rentEur * 100),
              basis: 'user' as const,
              sourceId: FACTS.fx.sourceId,
            },
      ];
      const totalMinor = lines.reduce((t, l) => t + ('amountMinor' in l ? l.amountMinor : 0), 0);
      const complete = lines.every((l) => l.basis !== 'missing');
      return {
        placeId: id,
        place: place.name,
        incomeMinor,
        lines,
        totalMinor,
        complete,
        ...(complete ? { remainingMinor: incomeMinor - totalMinor } : {}),
        missing: lines.filter((l) => l.basis === 'missing').map((l) => l.key),
      };
    }),
  };
}

export const TOOLS = {
  find_places: {
    input: z.strictObject({ query: z.string().min(1).max(80) }),
    run: ({ query }: { query: string }) => findPlaces(query),
  },
  get_place: {
    input: z.strictObject({ id: z.string().max(64) }),
    run: ({ id }: { id: string }) => getPlace(id),
  },
  compare_places: {
    input: z.strictObject({
      ids: z
        .array(z.string().max(64))
        .min(2)
        .max(4)
        .refine(distinctIds, { message: DUPLICATE_SELECTION }),
    }),
    run: ({ ids }: { ids: string[] }) => comparePlaces(ids),
  },
  get_climate: {
    input: z.strictObject({ id: z.string().max(64) }),
    run: ({ id }: { id: string }) => getClimate(id),
  },
  simulate_budget: {
    input: z.strictObject({
      placeIds: z
        .array(z.string().max(64))
        .min(1)
        .max(4)
        .refine(distinctIds, { message: DUPLICATE_SELECTION }),
      monthlyIncomeCad: z.number().int().min(0).max(1_000_000),
      rentEurByPlace: z.record(z.string().max(64), z.number().int().min(0).max(100_000)).optional(),
    }),
    run: (input: {
      placeIds: string[];
      monthlyIncomeCad: number;
      rentEurByPlace?: Record<string, number> | undefined;
    }) => simulateBudget(input),
  },
} as const;
