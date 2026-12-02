// @portfolio/genui — isomorphic core (no React). The model proposes a UISpec; this package decides what may render.
import { CORE_COMPONENTS } from './core.js';
import { createRegistry, registryPrompt, type RegistryConfig } from './registry.js';
import { pipeline } from './repair.js';
import { validate, type UISpec } from './spec.js';
import { StreamAssembler } from './stream.js';

export * from './limits.js';
export * from './text.js';
export * from './registry.js';
export * from './core.js';
export * from './spec.js';
export * from './repair.js';
export * from './stream.js';
export * from './events.js';
export * from './settle.js';

export type Runtime = ReturnType<typeof createRuntime>;

/** The core registry plus a product's extensions, with every runtime function bound to it. */
export function createRuntime(config: RegistryConfig = {}) {
  const registry = createRegistry(CORE_COMPONENTS, config);
  return {
    registry,
    validate: (input: unknown) => validate(registry, input),
    pipeline: (
      raw: unknown,
      previous: UISpec | null,
      opts?: { surfaceId?: string; revision?: number },
    ) => pipeline(registry, raw, previous, opts),
    assembler: (onPreview?: (spec: UISpec) => void) => new StreamAssembler(registry, onPreview),
    prompt: () => registryPrompt(registry),
  };
}
