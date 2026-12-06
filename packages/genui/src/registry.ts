// Semantic component registry (SF-02, SF-08). Each entry is a stable type + version, guidance for the model,
// a Zod 4 props schema, allowed children and actions. Core entries live in core.ts; each product registers its
// domain components as extensions, and the validator treats them exactly like core entries.
import { z } from 'zod';
import { LIMITS } from './limits.js';
import { Id, ItemId, Label, SafeText, SourceRef, safeText } from './text.js';

export type ComponentRole =
  /** Arranges other blocks; never counted as content. */
  | 'layout'
  /** A content block the user came for. Repair drop ratios count only these. */
  | 'primary'
  /** Provenance and caveats (sources, assumptions). Kept, but not counted as content. */
  | 'support';

export type Trust = 'tool_fact' | 'retrieved_untrusted' | 'model_inference';
export type Availability = 'available' | 'null' | 'gap';

export interface Issue {
  code: string;
  path: string;
  msg: string;
}

/** What a component's own rules can see about the spec's sources. */
export interface SourceLookup {
  get(id: string): { trust: Trust; availability: Availability } | undefined;
}

/** Schemas a props factory builds from, bound to the registry's URL allowlist. */
export interface SchemaContext {
  text: typeof SafeText;
  label: typeof Label;
  id: typeof Id;
  itemId: typeof ItemId;
  sourceRef: typeof SourceRef;
  /** https URL on the registry allowlist. */
  url: z.ZodType<string>;
  /** Image with mandatory alt text and rights label (Mosaic, Atria, Atelier PRDs). */
  image: z.ZodType<Image>;
  /** Internal route the app owns; never an external destination. */
  route: z.ZodType<string>;
}

export interface Image {
  url: string;
  alt: string;
  rightsLabel: string;
  sourceRef: string;
}

export interface ComponentDefinition<S extends z.ZodType = z.ZodType> {
  type: string;
  version: string;
  description: string;
  useWhen: string;
  avoidWhen: string;
  role: ComponentRole;
  /** 'none' for leaves, 'any' for layout containers, or an explicit list of child types. */
  children: 'none' | 'any' | readonly string[];
  actions: readonly string[];
  props: (ctx: SchemaContext) => S;
  /** Extra semantic rules (e.g. a `fact` label needs a `tool_fact` source). Paths are relative to props. */
  check?(props: z.infer<S>, sources: SourceLookup): Issue[];
  /**
   * Conservative repair on unvalidated props: may only remove, truncate, coerce a numeric string or downgrade a
   * label. Must never invent facts, URLs, sources or actions. Mutates `props`; returns what it did.
   */
  repair?(props: Record<string, unknown>, ctx: RepairContext): string[];
}

export interface RepairContext extends SourceLookup {
  isAllowedUrl(url: unknown): boolean;
}

/** Identity helper that keeps the props type for renderers. */
export const defineComponent = <S extends z.ZodType>(def: ComponentDefinition<S>) => def;

export type PropsOf<D> = D extends ComponentDefinition<infer S> ? z.infer<S> : never;

/** Built-in action kinds and their payloads. Payloads are server-defined, never model-defined. */
export const CORE_ACTIONS = {
  select: z.strictObject({ itemId: ItemId }),
  compare_add: z.strictObject({ itemId: ItemId }),
  refine: z.strictObject({
    field: z.string().max(40),
    value: z.union([z.string().max(120), z.number()]),
  }),
  open_detail: z.strictObject({ itemId: ItemId }),
  clarify_answer: z.strictObject({
    optionId: ItemId.optional(),
    freeText: safeText(300).optional(),
  }),
  navigate_internal: z.strictObject({}),
  save: z.strictObject({ itemId: ItemId }),
} as const;

/** Hosts the model may reference for media and source links (https only). Apps extend, never replace. */
export const DEFAULT_URL_ALLOWLIST = [
  'upload.wikimedia.org',
  'commons.wikimedia.org',
  'en.wikipedia.org',
  'www.wikidata.org',
  'images.metmuseum.org',
  'www.metmuseum.org',
  'www.artic.edu',
  'www.clevelandart.org',
  'openaccess-cdn.clevelandart.org',
] as const;

export const DEFAULT_INTERNAL_ROUTE =
  /^\/(mosaic|atria|atelier|habitat|forma|work|contact)(\/[a-z0-9-]{1,64}){0,4}$/;

export interface RegistryConfig {
  extensions?: readonly ComponentDefinition[];
  /** Extra hosts on top of DEFAULT_URL_ALLOWLIST. */
  urlAllowlist?: readonly string[];
  internalRoute?: RegExp;
  /** Domain action kinds with their payload schemas. Cannot redefine a core kind. */
  actions?: Record<string, z.ZodType>;
}

export interface RegisteredComponent {
  def: ComponentDefinition;
  schema: z.ZodType;
}

export interface Registry {
  components: ReadonlyMap<string, RegisteredComponent>;
  actions: Readonly<Record<string, z.ZodType>>;
  internalRoute: RegExp;
  isAllowedUrl(url: unknown): boolean;
  ctx: SchemaContext;
}

const COMPONENT_TYPE = /^[A-Z][A-Za-z0-9]{1,40}$/;

export function createRegistry(
  core: readonly ComponentDefinition[],
  config: RegistryConfig = {},
): Registry {
  const hosts = new Set<string>([...DEFAULT_URL_ALLOWLIST, ...(config.urlAllowlist ?? [])]);
  const internalRoute = config.internalRoute ?? DEFAULT_INTERNAL_ROUTE;
  const isAllowedUrl = (u: unknown): boolean => {
    if (typeof u !== 'string' || u.length > 500) return false;
    try {
      const url = new URL(u);
      return url.protocol === 'https:' && !url.username && !url.password && hosts.has(url.hostname);
    } catch {
      return false;
    }
  };
  const url = z.string().max(500).refine(isAllowedUrl, 'url_not_allowlisted');
  const ctx: SchemaContext = {
    text: SafeText,
    label: Label,
    id: Id,
    itemId: ItemId,
    sourceRef: SourceRef,
    url,
    image: z.strictObject({ url, alt: Label, rightsLabel: Label, sourceRef: SourceRef }),
    route: z.string().regex(internalRoute),
  };

  const components = new Map<string, RegisteredComponent>();
  const add = (def: ComponentDefinition, origin: 'core' | 'extension') => {
    if (!COMPONENT_TYPE.test(def.type)) throw new Error(`Invalid component type "${def.type}"`);
    if (components.has(def.type))
      throw new Error(
        origin === 'extension'
          ? `Extension "${def.type}" would replace an existing component`
          : `Duplicate core component "${def.type}"`,
      );
    components.set(def.type, { def, schema: def.props(ctx) });
  };
  for (const def of core) add(def, 'core');
  for (const def of config.extensions ?? []) add(def, 'extension');

  const actions: Record<string, z.ZodType> = { ...CORE_ACTIONS };
  for (const [kind, schema] of Object.entries(config.actions ?? {})) {
    if (kind in actions) throw new Error(`Action kind "${kind}" is already defined`);
    if (!/^[a-z][a-z_]{1,30}$/.test(kind)) throw new Error(`Invalid action kind "${kind}"`);
    actions[kind] = schema;
  }
  for (const { def } of components.values()) {
    for (const kind of def.actions)
      if (!(kind in actions)) throw new Error(`${def.type} declares unknown action "${kind}"`);
    if (Array.isArray(def.children))
      for (const child of def.children as readonly string[])
        if (!components.has(child)) throw new Error(`${def.type} allows unknown child "${child}"`);
  }

  return { components, actions, internalRoute, isAllowedUrl, ctx };
}

export const allowsChild = (parent: ComponentDefinition, childType: string): boolean =>
  parent.children === 'any' ||
  (parent.children !== 'none' && (parent.children as readonly string[]).includes(childType));

/**
 * Prompt-facing registry summary: what the model is told it may compose. With `props`, each entry also carries
 * its props as JSON Schema (input side), so a live model knows the exact shapes the validator will accept. The
 * type is written bare, as a node's `type` must be; the version is a separate label, so it is not copied into
 * the type.
 */
export function registryPrompt(registry: Registry, opts: { props?: boolean } = {}): string {
  return [...registry.components.values()]
    .map(({ def, schema }) => {
      const children =
        def.children === 'none' ? 'none' : def.children === 'any' ? 'any' : def.children.join('|');
      const line = `- ${def.type} (${def.role}, version ${def.version}): ${def.description} Use: ${def.useWhen} Avoid: ${def.avoidWhen} Children: ${children} Actions: ${def.actions.join('|') || 'none'}`;
      if (!opts.props) return line;
      const { $schema: _, ...props } = z.toJSONSchema(schema, {
        unrepresentable: 'any',
        io: 'input',
      });
      return `${line}\n  Props: ${JSON.stringify(props)}`;
    })
    .join('\n');
}

export { LIMITS };
