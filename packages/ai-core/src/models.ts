// Model names live here (and can be overridden by env on the server), never inline in feature code (SIE-64).
// Tiering follows the shared foundation plan (SF-07): cheap live default, stronger model for saved demos.

export const MODELS = {
  /** Saved portfolio demos: generated once with the best settings. */
  savedDemo: 'claude-sonnet-5-5',
  /** Live mode default: cheap, always behind runtime validation. */
  liveDefault: 'claude-haiku-5-5',
} as const;

export type ModelRole = keyof typeof MODELS;
