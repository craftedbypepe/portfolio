// Hard limits on model-proposed UI (SF-02). The validator, repair and stream guard all read these.

export const LIMITS = {
  maxNodes: 60,
  maxDepth: 6,
  maxBytes: 32_000,
  maxText: 1_200,
  maxLabel: 120,
  maxItems: 24,
  maxChildren: 12,
  maxSources: 40,
  maxActions: 30,
} as const;

/** Bounded repair (SF-02): at most two passes, never more than 40% of primary content dropped. */
export const REPAIR = {
  maxPasses: 2,
  maxDropRatio: 0.4,
  /**
   * Drop-rule floor (SA-SHR-06): a small surface (at most this many primary blocks) that keeps at least one
   * primary block is kept instead of falling back, so one unsupported block can't blank a two-block answer.
   */
  smallSurfacePrimaries: 3,
} as const;
