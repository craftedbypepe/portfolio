// The surface container (SF-09). Renders a validated UISpec through trusted renderers only, and owns the
// accessibility rules from Stage A: focus moves to the surface heading only when the composition changes (never
// because of streaming), updates are announced politely at commit boundaries, and aria-busy marks streaming.
import { useEffect, useMemo, useRef, type ReactNode } from 'react';
import type { Registry } from '../registry.js';
import type { UIAction, UINode, UISpec } from '../spec.js';
import { CORE_RENDERERS, type RenderContext, type RendererMap } from './renderers.js';

export interface SurfaceProps {
  spec: UISpec;
  registry: Registry;
  onAction: (action: UIAction, payload: unknown) => void;
  /** True while a stream is filling this surface: actions are disabled and focus is not moved. */
  streaming?: boolean;
  /** Domain renderers for registry extensions, merged over the core ones. */
  renderers?: RendererMap;
  images?: RenderContext['images'];
  /** Polite status message (e.g. "Updated: compare", or the interrupted-stream notice). */
  announcement?: string;
  /** Visible heading for the surface; defaults to the intent label. */
  heading?: ReactNode;
  /** Shown above the surface, e.g. the "Recorded demo" label. */
  badge?: ReactNode;
}

const compositionKey = (spec: UISpec) =>
  `${spec.surfaceId}|${spec.intent.label}|${spec.root}|${spec.nodes.map((n) => n.type).join(',')}`;

export function Surface({
  spec,
  registry,
  onAction,
  streaming = false,
  renderers,
  images = 'placeholder',
  announcement,
  heading,
  badge,
}: SurfaceProps) {
  const map = useMemo(() => ({ ...CORE_RENDERERS, ...renderers }), [renderers]);
  const byId = useMemo(() => new Map(spec.nodes.map((n) => [n.id, n])), [spec]);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const lastKey = useRef<string | null>(null);
  const key = compositionKey(spec);

  useEffect(() => {
    if (streaming) return;
    if (lastKey.current !== null && lastKey.current !== key) headingRef.current?.focus();
    lastKey.current = key;
  }, [key, streaming]);

  const ctx: RenderContext = {
    spec,
    streaming,
    images,
    isAllowedUrl: registry.isAllowedUrl,
    onAction,
  };

  const renderNode = (id: string, seen: Set<string>): ReactNode => {
    const node: UINode | undefined = byId.get(id);
    // Unknown, unregistered or unrenderable types never reach the DOM; cycles are cut defensively.
    if (!node || seen.has(id) || !registry.components.has(node.type)) return null;
    const Render = map[node.type];
    if (!Render) return null;
    const next = new Set(seen).add(id);
    const children = (node.children ?? []).map((c) => renderNode(c, next));
    return (
      <div key={node.id} data-node-id={node.id} data-type={node.type}>
        <Render node={node} ctx={ctx}>
          {children}
        </Render>
      </div>
    );
  };

  return (
    <section
      aria-labelledby={`${spec.surfaceId}-heading`}
      aria-busy={streaming || undefined}
      data-surface-id={spec.surfaceId}
      data-revision={spec.revision}
      className="flex flex-col gap-4"
    >
      {badge}
      <h2
        id={`${spec.surfaceId}-heading`}
        ref={headingRef}
        tabIndex={-1}
        className="text-2xl font-semibold outline-none"
      >
        {heading ?? spec.intent.label}
      </h2>
      {renderNode(spec.root, new Set())}
      <p role="status" aria-live="polite" className="sr-only">
        {announcement}
      </p>
    </section>
  );
}
