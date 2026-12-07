// Forma live composer for authorised Stage B evaluation runs (SIE-151), built on the shared kit. Not part of
// the main entry ("@portfolio/forma-core/live"), so no app bundles a provider. The model gets {message, state},
// the engine tools and the real registry; the server frames and validates everything it writes.
import { factTools, liveComposer, liveInstructions } from '@portfolio/agent/live';
import { FACTS, TOOLS, formaRuntime, toSource } from './domain.js';

export const LIVE_PROMPT_VERSION = 'forma-compose-live-v2';

/**
 * Forma's domain rules (PRD v2 C.6 #7, E.1, E.6, E.7, E.10), added after the kit's shared rules. v2 (2026-12-07)
 * adds the reply-text rule: in step 2 Sonnet twice called a tool named "n" to deliver nodes (FOR-L-04).
 */
export const FORMA_RULES = [
  'Geometry comes only from the tools. Never compute or estimate a coordinate, length, area, width or validity yourself; copy the numbers a tool returned.',
  'Areas are centreline areas: set areaBasis "centreline". Never state a metric value when the tool says scaleConfirmed is false; ask for a known dimension instead.',
  'Every edit is a proposal. Call preview_edit and show its verdict in a GeometryProposal. Nothing is applied until the user applies it: never say an edit was made, applied, saved or that the plan now has the new value.',
  'If preview_edit returns status "rejected", show status "rejected" with the engine\'s reason. Do not present it as a preview, and do not change the numbers to make it pass.',
  'Locked (typed) dimensions are never changed by a proposal.',
  'If a request does not say which room, wall or opening, state.selection does not settle it, and the plan has more than one candidate, compose a Clarify with one option per candidate. If the goal is vague ("make it better"), ask for one concrete goal.',
  'The screen is the text of your reply, never a tool call. The only tools are describe_plan, room_details, validate_plan and preview_edit; there is no tool named h, src, n or a.',
  'Sketch and photo recognition is not available: never claim to read, upload or convert a sketch or image.',
] as const;

export const FORMA_OUT_OF_SCOPE =
  'structural or load-bearing advice, building-code compliance or certification, cost or price estimates, converting a sketch or photo into a plan, anything outside the plan';

export const formaLiveContext = () => ({
  product: 'Forma, a floor-plan studio that explains a plan and previews validated edits',
  state:
    'state.planId is the plan in view (pass it to the tools). state.selection is the selected room, wall or opening as {"kind","id"}, or null. state.mode is "simple" or "expert". Resolve "this room", "that door" against state.selection.',
  rules: FORMA_RULES,
  outOfScope: FORMA_OUT_OF_SCOPE,
  registry: formaRuntime().registry,
});

export const liveInstructionsForma = () => liveInstructions(formaLiveContext());

export const FORMA_TOOL_DESCRIPTIONS: Record<keyof typeof TOOLS, string> = {
  describe_plan:
    'The plan as the engine reads it: rooms with centreline areas, walls with lengths (and locked lengths), doors and windows with the rooms they serve, and whether the scale is confirmed.',
  room_details:
    'Rooms whose name or id matches `room`, each with area, doors and windows, and the validator findings that touch it. Several matches mean the request is ambiguous; an empty list means no such room.',
  validate_plan:
    'The validator findings on the plan as it stands: errors block an edit, warnings are review items.',
  preview_edit:
    'Previews one edit on a copy of the plan and returns the engine verdict: status "preview" (valid, not applied) with changes and room areas, or "rejected" with the reason. Never applies anything.',
};

export const formaTools = factTools(TOOLS, FORMA_TOOL_DESCRIPTIONS, toSource);

/** Composer factory in the shape `liveEvalMain` expects: the model factory is injected (provider or script). */
export const formaLiveComposer = (modelFor: Parameters<typeof liveComposer>[0]['modelFor']) =>
  liveComposer({
    id: 'forma-composer-live',
    instructions: liveInstructionsForma(),
    tools: formaTools,
    modelFor,
  });

export const allowedSources = (): ReadonlySet<string> => new Set(FACTS.sources.map((s) => s.id));
