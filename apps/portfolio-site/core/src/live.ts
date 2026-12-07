// Portfolio Site live composer for authorised Stage B evaluation runs (SIE-151), built on the shared kit. There is
// no deployed site: this exists only to evaluate the Visitor Intelligence Engine's answerer and slot composer
// (PRD E.1). Input follows PRD E.6: the question and the current intent label, nothing else.
import { factTools, liveComposer, liveInstructions, type LiveContext } from '@portfolio/agent/live';
import { portfolioSiteRuntime, toSource, TOOLS } from './domain.js';

export const LIVE_PROMPT_VERSION = 'portfolio-site-compose-live-v1';

export const portfolioSiteTools = factTools(
  TOOLS,
  {
    list_projects:
      'Every portfolio project (slug, name, focus, summary, status, demoState) and a one-line description of the collection.',
    find_projects:
      'Projects whose name or slug matches a query, e.g. "Forma". An empty list means no such project.',
    career_evidence:
      'Career evidence the site may cite: owner-approved claims, plus placeholders that are not facts. Call it for any question about jobs, employers, roles, dates, clients or credentials.',
  },
  toSource,
);

/** Domain rules after the shared ones (PRD F-07, F-10, F-12, E.11). */
export const DOMAIN_RULES = [
  'Never invent or guess anything about the owner: no employers, clients, job titles, dates, years, metrics, quotes, salaries or credentials. Only approved claims from career_evidence may be stated as career facts.',
  'If the evidence a question needs is not available (career_evidence returns no approved claims), say plainly in a Text or LimitationNotice that this evidence is not available yet. Do not compose a CareerTimeline from placeholders.',
  'A placeholder record is never a fact. If you show one, its label must say "Placeholder".',
  'Copy each project\'s demoState exactly as the tools return it; never call a demo live unless the tool says "live".',
  'Never say who the visitor is or infer their employer or role.',
] as const;

export const LIVE_CONTEXT: LiveContext = {
  product:
    "the Portfolio Site, which answers visitors' questions about the owner's portfolio projects",
  state:
    "state.intent is the visitor's current focus label (overview, career, design, philosophy, engineering, collaboration, demo-status or out-of-scope); it never identifies the visitor.",
  rules: DOMAIN_RULES,
  outOfScope:
    'salary or rate negotiation, hiring decisions, claims about employers, identifying the visitor, generating code or layouts, unrelated questions',
  registry: portfolioSiteRuntime().registry,
};

export const portfolioSiteInstructions = (): string => liveInstructions(LIVE_CONTEXT);

/** The composer factory the live script hands to the kit: the model is injected (provider live, scripted in tests). */
export const portfolioSiteLiveComposer = (
  modelFor: Parameters<typeof liveComposer>[0]['modelFor'],
) =>
  liveComposer({
    id: 'portfolio-site-composer-live',
    instructions: portfolioSiteInstructions(),
    tools: portfolioSiteTools,
    modelFor,
  });
