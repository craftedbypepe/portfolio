// Bridges a Mastra agent run into genui NDJSON units (SF-06 items 2–5, SF-03).
// The model writes one NDJSON unit per line as text; tools supply facts. The server owns the framing: it drops
// any `end` or `err` unit the model writes, appends `end` only on a clean stop, and turns tool, model, abort
// and truncation failures into typed `err` units with fixed, non-sensitive messages. Raw provider errors
// (which carry stack traces) never reach the client.
import type { Agent } from '@mastra/core/agent';
import type { StreamError } from '@portfolio/genui';

export const MAX_STEPS = 4;
const MAX_LINE = 8_000;

export const STREAM_ERRORS = {
  tool_failed: 'A data source failed, so this view could not be completed.',
  model_error: 'The composer is unavailable right now.',
  incomplete: 'The answer was cut off before it finished.',
  cancelled: 'The request was cancelled.',
  step_limit: 'The request needed too many steps.',
} as const satisfies Record<string, string>;
export type StreamErrorCode = keyof typeof STREAM_ERRORS;

export const streamError = (code: StreamErrorCode): StreamError => ({
  code,
  message: STREAM_ERRORS[code],
});

export interface ComposeOptions {
  agent: Agent;
  /** Conversation input as Mastra accepts it (a string or messages). */
  input: Parameters<Agent['stream']>[0];
  signal: AbortSignal;
  maxSteps?: number;
  /** Fixed per-call model settings (Stage B run controls: fixed max output tokens, no silent retries). */
  modelSettings?: { maxOutputTokens?: number; maxRetries?: number };
  /**
   * Evaluation hook: every line the model wrote and whether the framing accepted it. It carries model output,
   * so it is for Stage B reports only, never for logs.
   */
  onLine?: (line: string, accepted: boolean) => void;
  /** Evaluation hook: which tool failed and why (may quote model arguments, so never for logs). */
  onToolError?: (tool: string, message: string) => void;
  /** Observability hook (SF-16): tool names and outcomes, never arguments or results. */
  onEvent?: (
    e:
      | { type: 'tool'; name: string; ok: boolean }
      | { type: 'finish'; reason: string; steps: number; usage: TokenUsage | null },
  ) => void;
}

/** Tokens over every step of one run, as the provider reported them. Null when the stream never finished. */
export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

const usageOf = (u: unknown): TokenUsage | null => {
  if (!u || typeof u !== 'object') return null;
  const n = (k: string) => Number((u as Record<string, unknown>)[k] ?? 0) || 0;
  return {
    inputTokens: n('inputTokens'),
    outputTokens: n('outputTokens'),
    cacheReadTokens: n('cachedInputTokens'),
    cacheWriteTokens: n('cacheCreationInputTokens'),
  };
};

const UNIT_KEYS = new Set(['h', 'src', 'n', 'a']);

/** Yields NDJSON lines (without trailing newline). Never throws: failures become a final `err` unit. */
export async function* composeStream(opts: ComposeOptions): AsyncGenerator<string> {
  const maxSteps = opts.maxSteps ?? MAX_STEPS;
  let buffer = '';
  let steps = 0;
  let finishReason = 'unknown';
  let usage: TokenUsage | null = null;
  const accept = (line: string): string | null => {
    const unit = frame(line);
    if (line.trim()) opts.onLine?.(line, unit !== null);
    return unit;
  };
  const frame = (line: string): string | null => {
    // A model sometimes writes a sentence and then the unit on the same line; keep the unit, drop the prose.
    const start = line.search(/\{"(?:h|src|n|a)":/);
    const t = (start > 0 ? line.slice(start) : line).trim();
    if (!t || t.length > MAX_LINE) return null;
    try {
      const unit = JSON.parse(t) as Record<string, unknown>;
      const keys = unit && typeof unit === 'object' ? Object.keys(unit) : [];
      return keys.length === 1 && UNIT_KEYS.has(keys[0] as string) ? JSON.stringify(unit) : null;
    } catch {
      return null; // malformed lines are dropped here; the client validator would reject them anyway
    }
  };

  let output: Awaited<ReturnType<Agent['stream']>>;
  try {
    output = await opts.agent.stream(opts.input, {
      maxSteps,
      abortSignal: opts.signal,
      ...(opts.modelSettings ? { modelSettings: opts.modelSettings } : {}),
    });
  } catch {
    yield JSON.stringify({ err: streamError(opts.signal.aborted ? 'cancelled' : 'model_error') });
    return;
  }

  try {
    for await (const chunk of output.fullStream as AsyncIterable<{
      type: string;
      payload?: Record<string, unknown>;
    }>) {
      switch (chunk.type) {
        case 'step-start':
          steps++;
          break;
        case 'text-delta': {
          buffer += String(chunk.payload?.['text'] ?? '');
          let nl: number;
          while ((nl = buffer.indexOf('\n')) >= 0) {
            const line = accept(buffer.slice(0, nl));
            buffer = buffer.slice(nl + 1);
            if (line) yield line;
          }
          break;
        }
        case 'tool-result':
          opts.onEvent?.({ type: 'tool', name: String(chunk.payload?.['toolName']), ok: true });
          break;
        case 'tool-error': {
          const error = chunk.payload?.['error'];
          opts.onEvent?.({ type: 'tool', name: String(chunk.payload?.['toolName']), ok: false });
          opts.onToolError?.(
            String(chunk.payload?.['toolName']),
            String(error instanceof Error ? error.message : error).slice(0, 500),
          );
          yield JSON.stringify({ err: streamError('tool_failed') });
          return;
        }
        case 'abort':
          yield JSON.stringify({ err: streamError('cancelled') });
          return;
        case 'error':
          yield JSON.stringify({
            err: streamError(opts.signal.aborted ? 'cancelled' : 'model_error'),
          });
          return;
        case 'finish': {
          const step = chunk.payload?.['stepResult'] as { reason?: string } | undefined;
          finishReason = step?.reason ?? 'unknown';
          // Mastra's final `finish` carries the usage summed over every step.
          usage = usageOf((chunk.payload?.['output'] as { usage?: unknown } | undefined)?.usage);
          break;
        }
      }
    }
  } catch {
    yield JSON.stringify({ err: streamError(opts.signal.aborted ? 'cancelled' : 'model_error') });
    return;
  }

  const tail = accept(buffer);
  if (tail) yield tail;
  opts.onEvent?.({ type: 'finish', reason: finishReason, steps, usage });
  if (opts.signal.aborted) yield JSON.stringify({ err: streamError('cancelled') });
  else if (finishReason === 'stop') yield JSON.stringify({ end: true });
  else if (finishReason === 'tool-calls' && steps >= maxSteps)
    yield JSON.stringify({ err: streamError('step_limit') });
  else yield JSON.stringify({ err: streamError('incomplete') });
}
