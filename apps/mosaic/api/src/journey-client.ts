// Drives the Mosaic API like the browser does: session cookie, then one compose request per message, each
// response validated and settled with the Mosaic registry. Used by the integration test and the recorder.
import { readNdjson, settleStream, type PipelineResult, type StreamStats } from '@portfolio/genui';
import {
  INITIAL_STATE,
  mosaicRuntime,
  nextState,
  route,
  type MosaicState,
} from '@portfolio/mosaic-core';

export interface StepResult {
  message: string;
  stateBefore: MosaicState;
  ndjson: string;
  stats: StreamStats;
  settled: PipelineResult;
}

export async function runOverHttp(
  base: string,
  messages: readonly string[],
): Promise<StepResult[]> {
  const rt = mosaicRuntime();
  const session = await fetch(`${base}/api/session`, { method: 'POST' });
  const cookie = (session.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
  let state = INITIAL_STATE;
  let previous: PipelineResult['spec'] | null = null;
  const out: StepResult[] = [];
  for (const message of messages) {
    const res = await fetch(`${base}/api/compose`, {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ message }),
    });
    const ndjson = await res.text();
    const bytes = new TextEncoder().encode(ndjson);
    const result = await readNdjson(new Blob([bytes]).stream(), rt.assembler());
    const settled = settleStream(rt.registry, result, previous);
    out.push({ message, stateBefore: state, ndjson, stats: result.stats, settled });
    state = nextState(
      state,
      route(message, state),
      settled.outcome === 'fallback' ? null : settled.spec,
    );
    if (settled.outcome !== 'fallback') previous = settled.spec;
  }
  return out;
}
