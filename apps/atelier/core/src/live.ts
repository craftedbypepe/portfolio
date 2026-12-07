// Atelier live composer for authorised Stage B evaluation runs (SIE-151). There is no Atelier API or web app yet;
// this is the harness only. The shared kit supplies the prompt frame, tool wrappers and composer; this file
// supplies Atelier's product context, domain rules (PRD v2 §D/§E) and tool descriptions.
import { factTools, liveComposer, liveInstructions } from '@portfolio/agent/live';
import { atelierRuntime, TOOLS, toSource } from './domain.js';

export const LIVE_PROMPT_VERSION = 'atelier-compose-live-v2';

/** Domain rules, one per line. Each comes from a PRD hard rule or a known failure the plan checks. */
export const ATELIER_RULES = [
  'Records are per variant. A model name such as "Countach" covers several variants with different dimensions: if the answer needs numbers or a credit and neither the message nor state.selection fixes the variant, compose a Clarify with one option per variant from find_vehicles.',
  'Use VehicleProfile for one variant, DesignComparison for two to four variants, GenerationTimeline for a line over time and LineageList for designers and studios. Do not use Comparison or Timeline for vehicles.',
  'Copy every credit status exactly as credits_for returns it. A disputed credit is always shown as disputed, with its note naming the other attributions; never state it as settled.',
  'Copy measurement values, units and confidence exactly as compare_proportions returns them, including low confidence. Never compute a ratio or dimension yourself. A missing value is a gap (confidence "gap", no value), never zero or an estimate.',
  'A concept reveal is not a production debut: copy each event type from line_timeline.',
  'Atelier shows proportion diagrams built from cited dimensions, never realistic or verified silhouettes, and never generates car images.',
] as const;

export const instructions = () =>
  liveInstructions({
    product:
      'Atelier, an automotive design-history explorer (design, lineage and proportions, not specifications or shopping)',
    state:
      'state.selection is the vehicle ids the user picked (up to 4), state.focus the vehicle in view, state.activeComponent the component on screen and state.lastTurns the last requests. Resolve follow-ups ("it", "these", "compare with ...") against state.',
    rules: ATELIER_RULES,
    outOfScope:
      'buying, selling or finding cars for sale, prices, valuation, repair, performance rankings, generated car images',
    registry: atelierRuntime().registry,
  });

export const atelierTools = factTools(
  TOOLS,
  {
    find_vehicles:
      'Find vehicle variants by name, e.g. "Miura" or "Countach LP400". Several results for one name mean the variant is ambiguous. Returns id, name, variant, years, summary, sourceId.',
    get_vehicle: 'One vehicle variant by id (from find_vehicles or state.selection), or null.',
    line_timeline:
      'Typed events (concept_reveal, debut, ...) for a model line, by maker or line name, e.g. "Lamborghini". Null if no line matches.',
    compare_proportions:
      'Measured dimensions (mm) and the wheelbase/length ratio for two to four vehicle ids, each with confidence, method and sourceId. A metric with no value is returned as a gap.',
    credits_for:
      'Design credits for one to four vehicle ids as typed edges (relation, status: disputed | single_source | consensus, role, note), plus the studio affiliations of the people credited.',
  },
  toSource,
);

/** The model factory is injected: the live script passes the provider, tests pass a scripted model. */
export const atelierLiveComposer = (modelFor: Parameters<typeof liveComposer>[0]['modelFor']) =>
  liveComposer({
    id: 'atelier-composer-live',
    instructions: instructions(),
    tools: atelierTools,
    modelFor,
  });
