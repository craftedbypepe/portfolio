// Real provider models, for authorised live runs only (Stage B evaluation, SIE-151). Exported from
// "@portfolio/agent/live" so the deployed app never bundles a provider: visitor live AI is separately unapproved.
// Only the approved pair can be built, and the key is passed in by the caller from the owner's own environment.
import { createAnthropic } from '@ai-sdk/anthropic';
import { MODELS } from '@portfolio/ai-core';

const APPROVED: ReadonlySet<string> = new Set(Object.values(MODELS));

export type LiveLanguageModel = ReturnType<ReturnType<typeof createAnthropic>>;

export function liveModel(modelId: string, apiKey: string): LiveLanguageModel {
  if (!APPROVED.has(modelId)) throw new Error(`Model ${modelId} is not in the approved pair`);
  if (!apiKey) throw new Error('No provider key');
  return createAnthropic({ apiKey })(modelId);
}
