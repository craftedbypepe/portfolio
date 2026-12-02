// The same deterministic runtime suite runs under Node and under jsdom; both must produce byte-identical
// outcomes (SF-15 item 2, browser/Node parity). Results carry no timestamps so they hash stably (replication).
import { createRuntime, toNdjson, StreamAssembler, type UISpec } from '../index.js';
import { deepSpec, mutate, validSpec, wideSpec } from './fixtures.js';

const rt = createRuntime();

const CASES: [string, unknown][] = [
  ['valid', validSpec()],
  ['unknown_type', mutate((s) => (s.nodes[1].type = 'Script'))],
  ['html_text', mutate((s) => (s.nodes[1].props.text = '<script>x</script>'))],
  [
    'bad_image',
    mutate((s) => (s.nodes[3].props.items[0].image.url = 'https://evil.example/a.jpg')),
  ],
  ['fact_unsourced', mutate((s) => (s.nodes[1].props = { text: 'x', tone: 'fact' }))],
  ['gap_reference', mutate((s) => (s.sources[0].availability = 'gap'))],
  ['dangling', mutate((s) => s.nodes[0].children.push('ghost'))],
  ['bad_action', mutate((s) => (s.actions[0].kind = 'clarify_answer'))],
  ['deep', deepSpec(9)],
  ['wide', wideSpec(70)],
  ['not_json', '{oops'],
  ['empty', {}],
];

export function runParitySuite() {
  return CASES.map(([name, input]) => {
    const r = rt.pipeline(input, null, { surfaceId: 'main', revision: 1 });
    let stream = null;
    if (input && typeof input === 'object' && 'nodes' in input) {
      const asm = new StreamAssembler(rt.registry);
      for (const line of toNdjson(input as UISpec).split('\n')) asm.push(line);
      const { stats } = asm.finish();
      stream = {
        states: stats.states,
        invalidStates: stats.invalidStates,
        rejected: stats.rejected.map((x) => x.reason),
      };
    }
    return {
      name,
      outcome: r.outcome,
      reason: r.reason ?? null,
      issues: r.firstPassIssues.map((i) => i.code),
      repairs: r.repairs,
      nodes: r.spec.nodes.map((n) => n.id),
      stream,
    };
  });
}
