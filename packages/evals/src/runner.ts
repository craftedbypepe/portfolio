// Runs deterministic cases through their mechanic and returns scorecard rows. Model-dependent cases are not run
// here: they need recorded outputs (mode "recorded") or an authorised live run (mode "live", Stage B).
import { pipeline, type Registry, type UISpec } from '@portfolio/genui';
import { EvalCaseSchema, type EvalCase } from './case.js';
import {
  compositionFaults,
  groundSentences,
  matchEntity,
  sourceReferenceVerdict,
  type CompositionExpectation,
  type EntityRef,
} from './mechanics.js';
import type { Dimension, ResultRow } from './scorecard.js';

export interface RunContext {
  registry: Registry;
  /** Project router for FE-02/FE-06 cases: decides intent and whether an agent call is needed. */
  router?: (
    input: unknown,
    context: Record<string, unknown>,
  ) => { intent: string; agentCall: boolean };
}

type Observation = { verdict: 'pass' | 'reject' | 'flag'; codes: string[] };

const DIMENSION: Record<EvalCase['mechanic'], Dimension> = {
  'FE-01': 'grounding',
  'FE-02': 'routing',
  'FE-08': 'grounding',
  'FE-09': 'grounding',
  'FE-11': 'composition',
  pipeline: 'schema',
};

function observe(c: EvalCase, ctx: RunContext): Observation {
  const input = c.input as Record<string, unknown>;
  switch (c.mechanic) {
    case 'FE-01': {
      const m = matchEntity(input['a'] as EntityRef, input['b'] as EntityRef);
      return m.match
        ? { verdict: 'pass', codes: [`by_${m.by}`] }
        : { verdict: 'reject', codes: [m.reason] };
    }
    case 'FE-08':
      return sourceReferenceVerdict(ctx.registry, input);
    case 'FE-09': {
      const flags = groundSentences(String(input['text']), input['evidence'] as string[]);
      return flags.length
        ? { verdict: 'flag', codes: flags.flatMap((f) => f.unsupported) }
        : { verdict: 'pass', codes: [] };
    }
    case 'FE-11': {
      const r = pipeline(ctx.registry, input['spec'], null);
      if (r.outcome === 'fallback') return { verdict: 'reject', codes: [r.reason ?? 'fallback'] };
      const faults = compositionFaults(r.spec as UISpec, input['expect'] as CompositionExpectation);
      return faults.length
        ? { verdict: 'flag', codes: faults.map((f) => f.code) }
        : { verdict: 'pass', codes: [] };
    }
    case 'pipeline': {
      const r = pipeline(ctx.registry, c.input, null);
      const verdict = r.outcome === 'pass' ? 'pass' : r.outcome === 'repair' ? 'flag' : 'reject';
      return {
        verdict,
        codes: r.outcome === 'pass' ? [] : [...new Set(r.firstPassIssues.map((i) => i.code))],
      };
    }
    case 'FE-02': {
      if (!ctx.router) throw new Error(`${c.caseId}: FE-02 needs a project router`);
      const r = ctx.router(c.input, c.context);
      const right = r.agentCall === c.agentCall;
      return {
        verdict: right ? 'pass' : 'reject',
        codes: [`intent:${r.intent}`, `agentCall:${r.agentCall}`],
      };
    }
  }
}

export function runCases(cases: readonly unknown[], ctx: RunContext): ResultRow[] {
  return cases.map((raw) => {
    const c = EvalCaseSchema.parse(raw);
    const o = observe(c, ctx);
    const codesOk = !c.expected.codes || c.expected.codes.every((code) => o.codes.includes(code));
    return {
      caseId: c.caseId,
      dimension: DIMENSION[c.mechanic],
      mode: 'deterministic' as const,
      pass: o.verdict === c.expected.verdict && codesOk,
      expected: c.expected.verdict + (c.expected.codes ? ` (${c.expected.codes.join(', ')})` : ''),
      observed: o.verdict + (o.codes.length ? ` (${o.codes.join(', ')})` : ''),
    };
  });
}
