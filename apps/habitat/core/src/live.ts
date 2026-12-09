// Habitat live composer for authorised Stage B evaluation runs (SIE-151), built on the shared kit. Not used by any
// deployed app: visitor live AI stays off until separately approved. The model gets {message, state}, the
// deterministic fact tools and the Habitat registry; the server frames and validates everything it writes.
// Exported from "@portfolio/habitat-core/live" so the main entry never pulls in Mastra.
import { factTools, liveComposer, liveInstructions } from '@portfolio/agent/live';
import { habitatRuntime, toSource, TOOLS } from './domain.js';

/** v3 (SIE-117): LifestyleSimulator is one flat node per place (component 0.2.0). */
export const LIVE_PROMPT_VERSION = 'habitat-compose-live-v3';

/** PRD v2 §E hard rules the prompt states and the registry checks where it cheaply can. */
export const HABITAT_RULES = [
  'Every number on screen comes from a tool result in this conversation. Never compute totals, remaining budget, rankings or conversions yourself: copy them from simulate_budget or compare_places.',
  'Never write a user-entered value. Rent is user-entered only: if state.scenario.rentEurByPlace has no figure for a place, the rent line stays basis "missing", the total stays incomplete and remainingMinor is left out.',
  "Write one LifestyleSimulator node per scenario simulate_budget returned, copying that scenario's placeId, place, incomeMinor, lines, totalMinor, complete and (only if present) remainingMinor; several places are several nodes, for example under a Stack.",
  'If no home city is given, use the hypothetical Montréal basket the simulator returns and say so in an AssumptionNote.',
  'Climate: say which period a value covers. If the user asks for 30-year averages or normals and get_climate returns normalsAvailable false, say plainly that they are not available; you may show the 2024 values labelled "2024 only", never as averages.',
  'Country-level figures (scope "country") must say they are country-level, never as if they described the city.',
  'Never put rent in PlaceComparison; compare only the rows compare_places returned, and list its omitted attributes with their reasons.',
  'Claims in PlaceComparison ("highest" / "lowest") must agree with the values in the same table.',
] as const;

export const habitatInstructions = (): string =>
  liveInstructions({
    product: 'Habitat, an honest lifestyle and city explorer with a transparent budget simulator',
    state:
      'state.selectedCities holds place ids the user already picked; resolve "Valencia", "both" or "there" against them before searching. state.scenario holds the monthly income (CAD), the home basis and rentEurByPlace (user-entered rent, EUR). state.preferences holds confirmed preferences.',
    rules: HABITAT_RULES,
    outOfScope:
      'visas, immigration, legal or financial advice, safety predictions, jobs, bookings, live rental listings, places or neighbourhoods not in our data',
    registry: habitatRuntime().registry,
  });

/** The model chooses tools by these descriptions, so they say what each returns and when it is the right one. */
export const habitatTools = factTools(
  TOOLS,
  {
    find_places:
      'Find places by name (accents and case ignored). Returns every match with id, name and country. More than one match means the name is ambiguous.',
    get_place:
      'One place by id with its sourced facts: value, unit, scope ("city" or "country") and period. Null if unknown.',
    compare_places:
      'Compare 2–4 places by id. Returns only rows every place has with the same unit, scope and period, plus omitted attributes with the reason. Rent is never included.',
    get_climate:
      'Monthly rainfall (mm) and mean temperature (°C) for a place by id, with its period label and whether 30-year normals are available.',
    simulate_budget:
      'Deterministic monthly budget for 1–4 places: monthlyIncomeCad (whole CAD) and optional rentEurByPlace (user-entered EUR per place id). Returns lines with basis, totalMinor, complete and, only when complete, remainingMinor, all in CAD cents.',
  },
  toSource,
);

/**
 * Composer factory for `liveEvalMain`. The model is injected: the live script passes the provider, tests pass a
 * scripted model at $0.
 */
export const habitatComposer = (modelFor: Parameters<typeof liveComposer>[0]['modelFor']) =>
  liveComposer({
    id: 'habitat-composer-live',
    instructions: habitatInstructions(),
    tools: habitatTools,
    modelFor,
  });
