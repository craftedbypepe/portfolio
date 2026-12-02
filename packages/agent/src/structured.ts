// Structured decisions through Mastra (SF-06 item 2), e.g. intent routing: the model returns an object that
// must parse against a Zod 4 schema; anything else is a typed failure, never a guess.
import type { Agent } from '@mastra/core/agent';
import type { z } from 'zod';

export async function decide<S extends z.ZodType>(
  agent: Agent,
  input: Parameters<Agent['generate']>[0],
  schema: S,
  signal?: AbortSignal,
): Promise<
  { ok: true; value: z.infer<S> } | { ok: false; reason: 'invalid_output' | 'model_error' }
> {
  try {
    const r = await agent.generate(input, {
      structuredOutput: { schema },
      ...(signal ? { abortSignal: signal } : {}),
    });
    const parsed = schema.safeParse(r.object);
    return parsed.success
      ? { ok: true, value: parsed.data }
      : { ok: false, reason: 'invalid_output' };
  } catch {
    return { ok: false, reason: 'model_error' };
  }
}
