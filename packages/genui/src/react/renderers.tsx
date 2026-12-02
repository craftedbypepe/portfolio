// Trusted renderers for the core registry (SF-09). Each renderer receives VALIDATED props only. They render
// text as React text nodes (never as HTML), check URLs against the allowlist a second time, and expose only the
// actions the spec declared for that component.
import {
  Badge,
  Button,
  Card as UICard,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Eyebrow,
  Placeholder,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@portfolio/ui';
import type { ReactNode } from 'react';
import type { Image } from '../registry.js';
import type { UIAction, UINode, UISpec } from '../spec.js';

export interface RenderContext {
  spec: UISpec;
  streaming: boolean;
  /** 'placeholder' never loads remote images (default until image rights are cleared). */
  images: 'placeholder' | 'load';
  isAllowedUrl(url: unknown): boolean;
  onAction(action: UIAction, payload: unknown): void;
}

export interface RenderProps<P = Record<string, unknown>> {
  node: UINode & { props: P };
  ctx: RenderContext;
  /** Rendered children, in order (layout components only). */
  children: ReactNode;
}

export type ComponentRenderer<P = never> = (props: RenderProps<P>) => ReactNode;
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- renderers are keyed by type; props were validated
export type RendererMap = Record<string, ComponentRenderer<any>>;

const actionsOf = (ctx: RenderContext, nodeId: string, kinds?: string[]) =>
  ctx.spec.actions.filter((a) => a.componentId === nodeId && (!kinds || kinds.includes(a.kind)));

/** Payload for a generic action button. Item actions carry the item id; single-entity components their own id. */
const payloadFor = (action: UIAction, nodeId: string, itemId?: string): unknown => {
  switch (action.kind) {
    case 'navigate_internal':
      return {};
    case 'refine':
      return { field: 'request', value: action.label };
    case 'clarify_answer':
      return { optionId: itemId };
    default:
      return { itemId: itemId ?? nodeId };
  }
};

export function ActionButtons({
  node,
  ctx,
  itemId,
  kinds,
}: {
  node: UINode;
  ctx: RenderContext;
  itemId?: string;
  kinds?: string[];
}) {
  const actions = actionsOf(ctx, node.id, kinds).filter((a) => a.kind !== 'clarify_answer');
  if (!actions.length) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {actions.map((a) => (
        <Button
          key={a.id}
          type="button"
          size="sm"
          variant="outline"
          disabled={ctx.streaming}
          data-action-id={a.id}
          onClick={() => ctx.onAction(a, payloadFor(a, node.id, itemId))}
        >
          {a.label}
        </Button>
      ))}
    </div>
  );
}

export function ImageBox({ image, ctx }: { image: Image; ctx: RenderContext }) {
  if (!ctx.isAllowedUrl(image.url)) return null; // defence in depth: validation already checked it
  return (
    <figure className="flex flex-col gap-1">
      {ctx.images === 'load' ? (
        <img
          src={image.url}
          alt={image.alt}
          loading="lazy"
          className="aspect-[4/3] w-full border object-cover"
        />
      ) : (
        <Placeholder label={`Image: ${image.alt}`} className="aspect-[4/3] w-full" />
      )}
      <figcaption className="text-muted-foreground text-xs">{image.rightsLabel}</figcaption>
    </figure>
  );
}

const TONE_LABEL: Record<string, string | undefined> = {
  fact: 'Fact',
  interpretation: 'Interpretation',
  disputed: 'Disputed',
  unavailable: 'Not available',
};

// Validated props, read with the shapes core.ts guarantees.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

export const CORE_RENDERERS: RendererMap = {
  Stack: ({ node, children }: RenderProps<{ direction: string; label?: string }>) => (
    <div
      role={node.props.label ? 'group' : undefined}
      aria-label={node.props.label}
      className={
        node.props.direction === 'horizontal'
          ? 'grid gap-4 md:grid-flow-col md:auto-cols-fr'
          : 'flex flex-col gap-4'
      }
    >
      {children}
    </div>
  ),

  Text: ({ node }: RenderProps<{ text: string; tone: string }>) => {
    const { text, tone } = node.props;
    const label = TONE_LABEL[tone];
    return (
      <p
        className={
          tone === 'lead'
            ? 'text-lg'
            : tone === 'caption'
              ? 'text-muted-foreground text-sm'
              : undefined
        }
      >
        {label && (
          <Badge
            variant={tone === 'disputed' ? 'destructive' : 'outline'}
            className="mr-2 align-middle"
          >
            {label}
          </Badge>
        )}
        {text}
      </p>
    );
  },

  Card: ({ node, ctx }: RenderProps<Any>) => (
    <UICard>
      <CardHeader>
        <CardTitle>
          <h3>{node.props.title}</h3>
        </CardTitle>
        {node.props.subtitle && <CardDescription>{node.props.subtitle}</CardDescription>}
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {node.props.image && <ImageBox image={node.props.image} ctx={ctx} />}
        {node.props.body && <p>{node.props.body}</p>}
        <ActionButtons node={node} ctx={ctx} />
      </CardContent>
    </UICard>
  ),

  Gallery: ({ node, ctx }: RenderProps<Any>) => (
    <section aria-labelledby={`${node.id}-h`} className="flex flex-col gap-3">
      <h3 id={`${node.id}-h`} className="font-semibold">
        {node.props.title}
      </h3>
      <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {node.props.items.map((it: Any) => (
          <li key={it.id} className="flex flex-col gap-2">
            <ImageBox image={it.image} ctx={ctx} />
            <p>{it.caption}</p>
            <ActionButtons node={node} ctx={ctx} itemId={it.id} />
          </li>
        ))}
      </ul>
    </section>
  ),

  Comparison: ({ node, ctx }: RenderProps<Any>) => (
    <section aria-labelledby={`${node.id}-h`} className="flex flex-col gap-3">
      <h3 id={`${node.id}-h`} className="font-semibold">
        {node.props.title}
      </h3>
      {/* Scrolls inside a focusable region on narrow screens (SA-SHR-11); Phase 5 designs a stacked variant. */}
      <div
        role="region"
        aria-label={`${node.props.title} (table)`}
        tabIndex={0}
        className="overflow-x-auto"
      >
        {/* A plain table: ui's Table adds its own non-focusable scroll container inside this region. */}
        <table className="w-full caption-bottom text-sm">
          <TableHeader>
            <TableRow>
              <TableHead scope="col">Attribute</TableHead>
              {node.props.subjects.map((s: Any) => (
                <TableHead scope="col" key={s.id}>
                  {s.label}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {node.props.rows.map((r: Any) => (
              <TableRow key={r.attribute}>
                <TableHead scope="row">{r.attribute}</TableHead>
                {node.props.subjects.map((s: Any) => {
                  const v = r.values.find((x: Any) => x.subjectId === s.id);
                  return (
                    <TableCell key={s.id} data-kind={v?.kind ?? 'unknown'}>
                      {v && v.kind !== 'unknown' ? v.value : 'Not recorded'}
                      {v?.kind === 'interpretation' && (
                        <span className="text-muted-foreground"> (interpretation)</span>
                      )}
                    </TableCell>
                  );
                })}
              </TableRow>
            ))}
          </TableBody>
        </table>
      </div>
      <ActionButtons node={node} ctx={ctx} />
    </section>
  ),

  Timeline: ({ node, ctx }: RenderProps<Any>) => (
    <section aria-labelledby={`${node.id}-h`} className="flex flex-col gap-3">
      <h3 id={`${node.id}-h`} className="font-semibold">
        {node.props.title}
      </h3>
      <ol className="flex flex-col gap-2 border-l pl-4">
        {node.props.events.map((e: Any) => (
          <li key={e.id}>
            <time className="label-mono mr-2">{e.date}</time>
            {e.label}
            {e.detail && <span className="text-muted-foreground"> — {e.detail}</span>}
          </li>
        ))}
      </ol>
      <ActionButtons node={node} ctx={ctx} />
    </section>
  ),

  MapPlaceholder: ({ node, ctx }: RenderProps<Any>) => (
    <section aria-labelledby={`${node.id}-h`} className="flex flex-col gap-3">
      <h3 id={`${node.id}-h`} className="font-semibold">
        {node.props.title}
      </h3>
      <Placeholder
        label={`Map · ${node.props.markers.length} places`}
        className="h-48"
        aria-hidden
      />
      <p className="text-muted-foreground text-sm">{node.props.textAlternative}</p>
      <ul className="text-sm">
        {node.props.markers.map((m: Any) => (
          <li key={m.id}>{m.label}</li>
        ))}
      </ul>
      <ActionButtons node={node} ctx={ctx} />
    </section>
  ),

  Chart: ({ node, ctx }: RenderProps<Any>) => {
    const max = Math.max(
      1,
      ...node.props.series.flatMap((s: Any) => s.points.map((p: Any) => p.y)),
    );
    return (
      <section aria-labelledby={`${node.id}-h`} className="flex flex-col gap-3">
        <h3 id={`${node.id}-h`} className="font-semibold">
          {node.props.title}
        </h3>
        <figure className="flex flex-col gap-2">
          <div aria-hidden className="flex flex-col gap-1">
            {node.props.series.map((s: Any) =>
              s.points.map((p: Any) => (
                <div
                  key={`${s.label}-${p.x}`}
                  className="grid grid-cols-[6rem_1fr_auto] items-center gap-2 text-sm"
                >
                  <span>{p.x}</span>
                  <span
                    className="bg-foreground h-2"
                    style={{ width: `${Math.max(0, (p.y / max) * 100)}%` }}
                  />
                  <span className="label-mono">
                    {p.y} {node.props.unit}
                  </span>
                </div>
              )),
            )}
          </div>
          <figcaption className="text-muted-foreground text-sm">
            {node.props.textAlternative}
          </figcaption>
        </figure>
        <ActionButtons node={node} ctx={ctx} />
      </section>
    );
  },

  Clarify: ({ node, ctx }: RenderProps<Any>) => {
    const act = actionsOf(ctx, node.id, ['clarify_answer'])[0];
    return (
      <section aria-labelledby={`${node.id}-h`} className="flex flex-col gap-3">
        <h3 id={`${node.id}-h`} className="font-semibold">
          {node.props.question}
        </h3>
        <div role="group" aria-labelledby={`${node.id}-h`} className="flex flex-wrap gap-2">
          {node.props.options.map((o: Any) => (
            <Button
              key={o.id}
              type="button"
              variant="outline"
              disabled={!act || ctx.streaming}
              data-action-id={act?.id}
              onClick={() => act && ctx.onAction(act, { optionId: o.id })}
            >
              {o.label}
            </Button>
          ))}
        </div>
      </section>
    );
  },

  SourceReference: ({ node, ctx }: RenderProps<{ sourceRef: string; label?: string }>) => {
    const s = ctx.spec.sources.find((x) => x.id === node.props.sourceRef);
    if (!s) return null;
    return (
      <p className="text-muted-foreground text-sm">
        <Eyebrow className="mr-2 inline">Source</Eyebrow>
        {node.props.label ?? s.title} · {s.trust.replace('_', ' ')} · retrieved{' '}
        {s.retrievedAt.slice(0, 10)}
      </p>
    );
  },

  AssumptionNote: ({ node, ctx }: RenderProps<{ text: string }>) => (
    <aside className="border-warning border-l-2 pl-3 text-sm">
      <Eyebrow>Assumption</Eyebrow>
      <p>{node.props.text}</p>
      <ActionButtons node={node} ctx={ctx} />
    </aside>
  ),

  LimitationNotice: ({ node, ctx }: RenderProps<Any>) => {
    const act = actionsOf(ctx, node.id, ['clarify_answer'])[0];
    return (
      <section aria-labelledby={`${node.id}-h`} className="flex flex-col gap-2 border p-4">
        <h3 id={`${node.id}-h`} className="font-semibold">
          Not something I can do here
        </h3>
        <p>{node.props.text}</p>
        {act && node.props.alternatives?.length ? (
          <div role="group" aria-label="Things I can do instead" className="flex flex-wrap gap-2">
            {node.props.alternatives.map((o: Any) => (
              <Button
                key={o.id}
                type="button"
                variant="outline"
                disabled={ctx.streaming}
                onClick={() => ctx.onAction(act, { optionId: o.id })}
              >
                {o.label}
              </Button>
            ))}
          </div>
        ) : null}
      </section>
    );
  },
};
