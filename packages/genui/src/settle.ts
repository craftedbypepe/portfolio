// What to render once a stream ends (SF-03). An interrupted or errored stream never replaces the user's
// surface: the previous one is kept and the reason is reported. A complete stream goes through the pipeline.
import type { Registry } from './registry.js';
import { fallbackSpec, pipeline, type PipelineResult } from './repair.js';
import type { UISpec } from './spec.js';
import type { StreamStats } from './stream.js';

export const INTERRUPTED_MESSAGE = 'Update interrupted. Your previous view is unchanged.';

export function settleStream(
  registry: Registry,
  result: { assembled: unknown; stats: StreamStats },
  previous: UISpec | null,
  opts: { surfaceId?: string; revision?: number } = {},
): PipelineResult {
  const { stats } = result;
  if (stats.error || stats.interrupted || !result.assembled) {
    const reason = stats.error ? `stream_error:${stats.error.code}` : 'interrupted';
    return {
      outcome: 'fallback',
      spec: previous ?? fallbackSpec(opts.surfaceId ?? 'surface', opts.revision ?? 0),
      firstPassIssues: [],
      repairs: [],
      reason,
      retainedPrevious: !!previous,
    };
  }
  return pipeline(registry, result.assembled, previous, opts);
}
