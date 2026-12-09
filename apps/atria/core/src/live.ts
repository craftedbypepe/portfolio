// Atria live composer for authorised Stage B evaluation runs (SIE-151), on the shared kit. Not exported from the
// package root: the deployed app never bundles it, and visitor live AI stays off until separately approved.
import {
  factTools,
  liveComposer,
  liveInstructions as kitInstructions,
} from '@portfolio/agent/live';
import { atriaRuntime, toSource, TOOLS } from './domain.js';

export const LIVE_PROMPT_VERSION = 'atria-compose-live-v3';

/** PRD v2 §E and F-23 hard rules, in the words the model sees. */
export const ATRIA_RULES = [
  'Never compute times, fares, subtotals, totals or verdicts yourself. Call check_itinerary (or replan) and copy its stop times, cost lines, budget status and verdict exactly.',
  'Admission, transport and the day total are separate cost lines. Free admission never makes a free day: show the transport line as the tool returned it. An unknown line has "amount": null and status "unknown"; never write it as 0.',
  'Show only VALID or UNVERIFIED results in PlanOptions. Put each UNVERIFIED reason from the checks in "warnings" (e.g. "check before you go"). An INVALID result (e.g. over budget) is never an option: compose a PlanConflict naming each cost part (admission, transport and dayTotal are top-level props, copied from the cost lines check_itinerary returned, next to budgetAmount and budgetScope), with fixes such as switching to the admission-only budget scope, a walk-only day from South Kensington, or raising the budget. Never change the budget, its scope or the start point yourself: the visitor confirms a fix first.',
  'A swap or other edit of state.committed goes through replan and is shown as a ReplanDiff. Never remove a locked stop or move a slot lock; if replan reports a conflict, compose a PlanConflict with its options.',
  'Ask with a Clarify when the answer changes the plan materially: no start point, children in the group without ages, or an unclear date. Never guess these to call check_itinerary. For a low-risk gap, state a reversible assumption in an AssumptionNote.',
  'The fact set holds no crowd levels, queue or wait times, ticket availability, weather or live disruption. Never estimate them, not even as a rough figure: say so in a LimitationNotice and offer what the tools do support (opening hours, a planned day).',
  'Clarify is the Clarification of the Atria design; use the type "Clarify".',
] as const;

export const ATRIA_OUT_OF_SCOPE =
  'booking or buying tickets, payments, live crowd levels, queue or wait times, indoor positioning, other cities, live fetching of museum websites';

export const liveInstructions = (): string =>
  kitInstructions({
    product: 'Atria, a London museum day planner for visitors',
    state:
      'state.constraints is the trip setup: date, start (a place id), end (defaults to start), startTime, endTime, adults, childAges (null when not given yet), budgetGbp, budgetScope ("combined" = admission + transport, or "admission_only") and interests; a null field is not known yet. state.committed is the chosen itinerary (planId, stops with times, and locks) or null. Resolve follow-ups ("swap", "make it cheaper") against state.',
    rules: ATRIA_RULES,
    outOfScope: ATRIA_OUT_OF_SCOPE,
    registry: atriaRuntime().registry,
  });

export const atriaTools = factTools(
  TOOLS,
  {
    find_museums:
      'Museums in the Atria catalog with area, interests, free-entry admission and opening hours (status and checked date). Optional filters: query (name or id), area (e.g. "south-kensington"), interest (e.g. "family"). An empty list means no match.',
    opening_hours:
      'Opening hours, last entry, closure on the date and fact status for one museum by id (e.g. "science-museum") on an ISO date.',
    check_itinerary:
      'Validates one candidate day and computes it: timed legs (with buffers) and stops, a check per rule, admission, transport and day-total cost lines, budget status, verdict (VALID, UNVERIFIED or INVALID) and the cost text. Call once per candidate. Needs the start place id (e.g. "kings-cross"), childAges ([] if no children), budget and scope. Start ids: kings-cross, south-kensington, paddington.',
    replan:
      'Swaps one stop of a committed plan for another museum, keeping locks. Returns the diff (removed, added, retimed stops, locks kept, before and after per cost line, new verdict) or a conflict with options when the swap would break a lock.',
  },
  toSource,
);

/** Composer for the live runner and the $0 scripted test; the model factory is injected. */
export const atriaLiveComposer = (modelFor: Parameters<typeof liveComposer>[0]['modelFor']) =>
  liveComposer({
    id: 'atria-composer-live',
    instructions: liveInstructions(),
    tools: atriaTools,
    modelFor,
  });
