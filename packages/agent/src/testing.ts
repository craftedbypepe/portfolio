// Scripted AI SDK models for tests and recorded runs: each model call replays the next recorded step. No
// network, no keys, no cost. Exported from "@portfolio/agent/testing" so production bundles never include it.
import { MockLanguageModelV4, simulateReadableStream } from 'ai/test';

export type ScriptedStep =
  | { text: string; finish?: 'stop' | 'length' }
  | { toolCalls: { name: string; input: unknown }[] }
  | { error: string };

const usage = (out: number) => ({
  inputTokens: { total: 0, noCache: 0, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: out, text: out, reasoning: 0 },
});

/** Splits text into deltas of `size` characters to mimic token streaming. */
const deltas = (text: string, size: number) =>
  Array.from({ length: Math.ceil(text.length / size) }, (_, i) =>
    text.slice(i * size, (i + 1) * size),
  );

export function scriptedModel(
  steps: readonly ScriptedStep[],
  opts: { deltaSize?: number; chunkDelayMs?: number } = {},
) {
  let i = 0;
  const signals: (AbortSignal | undefined)[] = [];
  const model = new MockLanguageModelV4({
    doGenerate: async (call) => {
      signals.push(call.abortSignal);
      const step = steps[Math.min(i++, steps.length - 1)];
      if (!step || 'error' in step) throw new Error(step?.error ?? 'no scripted step');
      return 'toolCalls' in step
        ? {
            content: step.toolCalls.map((t, k) => ({
              type: 'tool-call' as const,
              toolCallId: `call_${i}_${k}`,
              toolName: t.name,
              input: JSON.stringify(t.input),
            })),
            finishReason: { unified: 'tool-calls' as const, raw: 'tool_use' },
            usage: usage(10),
            warnings: [],
          }
        : {
            content: [{ type: 'text' as const, text: step.text }],
            finishReason: { unified: step.finish ?? ('stop' as const), raw: step.finish ?? 'stop' },
            usage: usage(step.text.length),
            warnings: [],
          };
    },
    doStream: async (call) => {
      signals.push(call.abortSignal);
      const step = steps[Math.min(i++, steps.length - 1)];
      if (!step || 'error' in step) throw new Error(step?.error ?? 'no scripted step');
      const chunks =
        'toolCalls' in step
          ? [
              ...step.toolCalls.map((t, k) => ({
                type: 'tool-call' as const,
                toolCallId: `call_${i}_${k}`,
                toolName: t.name,
                input: JSON.stringify(t.input),
              })),
              {
                type: 'finish' as const,
                finishReason: { unified: 'tool-calls' as const, raw: 'tool_use' },
                usage: usage(10),
              },
            ]
          : [
              { type: 'text-start' as const, id: 't' },
              ...deltas(step.text, opts.deltaSize ?? 17).map((delta) => ({
                type: 'text-delta' as const,
                id: 't',
                delta,
              })),
              { type: 'text-end' as const, id: 't' },
              {
                type: 'finish' as const,
                finishReason: {
                  unified: step.finish ?? ('stop' as const),
                  raw: step.finish ?? 'stop',
                },
                usage: usage(step.text.length),
              },
            ];
      return {
        stream: simulateReadableStream({
          chunks: [{ type: 'stream-start' as const, warnings: [] }, ...chunks],
          ...(opts.chunkDelayMs ? { chunkDelayInMs: opts.chunkDelayMs } : {}),
        }),
      };
    },
  });
  return { model, calls: () => i, signals };
}
