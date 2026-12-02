// DETERMINISTIC STAND-IN for the composing model (Phase 4 harness only). It is a real AI SDK v4 language model
// object, so Mastra drives it through the genuine tool loop: step 1 asks for the tools the routed intent needs;
// step 2 reads the tool results Mastra put in the prompt and writes the composition as NDJSON units.
// It is NOT model output and never presented as such. Replacing it with a provider model is a config change
// that needs owner approval (live AI, cost caps).
import { toNdjson } from '@portfolio/genui';
import { compose, route, type MosaicState } from '@portfolio/mosaic-core';
import { MockLanguageModelV4, simulateReadableStream } from 'ai/test';

export interface ComposerInput {
  message: string;
  state: MosaicState;
}

type Prompt = {
  role: string;
  content: string | { type: string; text?: string; toolName?: string }[];
}[];

const usage = {
  inputTokens: { total: 0, noCache: 0, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 0, text: 0, reasoning: 0 },
};

const lastUserText = (prompt: Prompt): string => {
  const user = [...prompt].reverse().find((m) => m.role === 'user');
  if (!user) return '';
  return typeof user.content === 'string'
    ? user.content
    : user.content.map((p) => p.text ?? '').join('');
};

/** Tool calls the routed intent needs (the plan a model would make). */
function plan(input: ComposerInput) {
  const r = route(input.message, input.state);
  const calls: { name: string; input: object }[] = [];
  for (const id of r.entities) calls.push({ name: 'get_entity', input: { id } });
  if (r.intent === 'discover' || r.intent === 'understand' || r.intent === 'compare')
    for (const id of r.entities) calls.push({ name: 'works_for', input: { id } });
  if (r.intent === 'understand')
    calls.push({ name: 'relations_for', input: { id: r.entities[0] } });
  if (r.intent === 'connect' && r.entities.length === 2)
    calls.push({ name: 'documented_links', input: { a: r.entities[0], b: r.entities[1] } });
  return calls;
}

export function standInComposer() {
  return new MockLanguageModelV4({
    provider: 'portfolio-stand-in',
    modelId: 'mosaic-deterministic-composer-v0',
    doStream: async (call) => {
      const prompt = call.prompt as unknown as Prompt;
      const input = JSON.parse(lastUserText(prompt)) as ComposerInput;
      const toolsDone = prompt.some((m) => m.role === 'tool');
      const calls = toolsDone ? [] : plan(input);
      const chunks = calls.length
        ? [
            ...calls.map((c, i) => ({
              type: 'tool-call' as const,
              toolCallId: `call_${i}`,
              toolName: c.name,
              input: JSON.stringify(c.input),
            })),
            {
              type: 'finish' as const,
              finishReason: { unified: 'tool-calls' as const, raw: 'tool_use' },
              usage,
            },
          ]
        : (() => {
            const spec = compose(route(input.message, input.state), input.state);
            const text = spec
              ? toNdjson(spec)
                  .split('\n')
                  .filter((l) => l && !l.includes('"end"'))
                  .join('\n') + '\n'
              : '';
            return [
              { type: 'text-start' as const, id: 't' },
              ...(text.match(/[^\n]*\n/g) ?? []).map((delta) => ({
                type: 'text-delta' as const,
                id: 't',
                delta,
              })),
              { type: 'text-end' as const, id: 't' },
              {
                type: 'finish' as const,
                finishReason: {
                  unified: (spec ? 'stop' : 'other') as 'stop' | 'other',
                  raw: 'stop',
                },
                usage,
              },
            ];
          })();
      return {
        stream: simulateReadableStream({
          chunks: [{ type: 'stream-start' as const, warnings: [] }, ...chunks],
        }),
      };
    },
  });
}
