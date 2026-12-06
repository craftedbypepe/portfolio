// Mosaic fact tools for Mastra, shared by the stand-in and the live composer. Each result carries the source
// records it rests on, in the exact shape a `src` unit needs, so a model can cite them without inventing any.
import { createTool } from '@mastra/core/tools';
import type { Source } from '@portfolio/genui';
import { TOOLS, toSource } from '@portfolio/mosaic-core';

const sourceIds = (v: unknown, out = new Set<string>()): Set<string> => {
  if (Array.isArray(v)) v.forEach((x) => sourceIds(x, out));
  else if (v && typeof v === 'object') {
    const id = (v as { sourceId?: unknown }).sourceId;
    if (typeof id === 'string') out.add(id);
  }
  return out;
};

export const withSources = (result: unknown): { result: unknown; sources: Source[] } => ({
  result,
  sources: [...sourceIds(result)].map(toSource),
});

const DESCRIPTIONS: Record<keyof typeof TOOLS, string> = {
  find_entities:
    'Entities (people, movements, traditions) whose name matches the query. More than one result means the name is ambiguous.',
  get_entity: 'One entity by id: name, kind, dates and summary.',
  works_for: 'Works made by a person, or belonging to a movement or tradition, by entity id.',
  relations_for:
    'Every relationship record involving an entity, each labelled documented or thematic.',
  documented_links:
    'Documented links between two entities, in either direction. An empty list means our sources record no documented link.',
};

export const mosaicTools = Object.fromEntries(
  Object.entries(TOOLS).map(([id, t]) => [
    id,
    createTool({
      id,
      description: DESCRIPTIONS[id as keyof typeof TOOLS],
      inputSchema: t.input,
      execute: async (input) => withSources((t.run as (i: unknown) => unknown)(input)),
    }),
  ]),
);
