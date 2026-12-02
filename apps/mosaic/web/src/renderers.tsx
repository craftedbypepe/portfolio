// Trusted renderers for the Mosaic registry extensions (sketch theme, text-first, no images in Phase 4).
import { ActionButtons, type RenderProps, type RendererMap } from '@portfolio/genui/react';
import { Badge, Eyebrow, Panel } from '@portfolio/ui';

type Any = Record<string, unknown>;
type Work = {
  id: string;
  title: string;
  maker: string;
  year: number;
  material: string;
  tier: number;
  rightsLabel: string;
};
type Rel = {
  id: string;
  from: string;
  to: string;
  label: string;
  kind: 'documented' | 'thematic';
  tier: string;
};
type Exhibit = {
  id: string;
  title: string;
  maker: string;
  year: number;
  rationale: string;
  claimKind: string;
};

// eslint-disable-next-line react-refresh/only-export-components -- module exports a renderer map, not components
const KindBadge = ({ kind }: { kind: string }) => (
  <Badge variant={kind === 'documented' ? 'outline' : 'secondary'} className="label-mono">
    {kind === 'documented' ? 'Documented' : kind === 'thematic' ? 'Thematic' : 'Interpretation'}
  </Badge>
);

export const MOSAIC_RENDERERS: RendererMap = {
  EntityProfile: ({ node, ctx }: RenderProps<Any>) => (
    <Panel label={String(node.props['kind']).toUpperCase()}>
      <h3 className="text-xl font-semibold">{String(node.props['name'])}</h3>
      <p className="label-mono text-muted-foreground mt-1">{String(node.props['dates'])}</p>
      <p className="mt-3">{String(node.props['summary'])}</p>
      <div className="mt-3">
        <ActionButtons node={node} ctx={ctx} />
      </div>
    </Panel>
  ),

  WorkGallery: ({ node, ctx }: RenderProps<Any>) => (
    <section aria-labelledby={`${node.id}-h`} className="flex flex-col gap-3">
      <h3 id={`${node.id}-h`} className="font-semibold">
        {String(node.props['title'])}
      </h3>
      <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {(node.props['works'] as Work[]).map((w) => (
          <li key={w.id} className="flex flex-col gap-2 border p-3">
            <p className="font-medium">{w.title}</p>
            <p className="text-sm">
              {w.maker} · {w.year}
            </p>
            <p className="text-muted-foreground text-sm">{w.material}</p>
            <p className="label-mono text-muted-foreground">
              Rights tier {w.tier} · {w.rightsLabel}
            </p>
            <ActionButtons node={node} ctx={ctx} itemId={w.id} />
          </li>
        ))}
      </ul>
    </section>
  ),

  RelationList: ({ node }: RenderProps<Any>) => {
    const rels = node.props['relations'] as Rel[];
    return (
      <section aria-labelledby={`${node.id}-h`} className="flex flex-col gap-3">
        <h3 id={`${node.id}-h`} className="font-semibold">
          {String(node.props['title'])}
        </h3>
        {rels.length === 0 ? (
          <p className="text-muted-foreground">
            {String(node.props['emptyText'] ?? 'No relationships found.')}
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {rels.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-2 border-l-2 pl-3">
                <span>
                  {r.from} — {r.label} — {r.to}
                </span>
                <KindBadge kind={r.kind} />
                <span className="label-mono text-muted-foreground">{r.tier}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    );
  },

  ExhibitionBoard: ({ node, ctx }: RenderProps<Any>) => (
    <section aria-labelledby={`${node.id}-h`} className="flex flex-col gap-3">
      <Eyebrow>Exhibition</Eyebrow>
      <h3 id={`${node.id}-h`} className="text-xl font-semibold">
        {String(node.props['theme'])}
      </h3>
      <ol className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {(node.props['exhibits'] as Exhibit[]).map((e) => (
          <li key={e.id} className="flex flex-col gap-2 border p-3">
            <p className="font-medium">
              {e.title} · {e.year}
            </p>
            <p className="text-sm">{e.maker}</p>
            <p className="text-sm">{e.rationale}</p>
            <KindBadge kind={e.claimKind} />
          </li>
        ))}
      </ol>
      <ActionButtons node={node} ctx={ctx} />
    </section>
  ),
};
