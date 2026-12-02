import type { Meta, StoryObj } from '@storybook/react-vite';
import { ArrowUpRight } from 'lucide-react';
import {
  Annotation,
  Badge,
  Button,
  Eyebrow,
  LineChartFrame,
  Panel,
  Placeholder,
  Stat,
} from '../index';

// Sketch theme (SIE-71): primitives and a sample screen. Switch sketch / blueprint / dark in the toolbar.
const meta = {
  title: 'Sketch/Primitives',
  parameters: { layout: 'padded' },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const Panels: Story = {
  render: () => (
    <div className="grid max-w-3xl gap-8 sm:grid-cols-2">
      <Panel label="Bordered panel">A boxed cell with a hairline border.</Panel>
      <Panel label="Cropped panel" cropped>
        Corner crop marks instead of a full border.
      </Panel>
      <Panel label="Dotted grid" grid className="sm:col-span-2">
        For charts and diagrams.
      </Panel>
    </div>
  ),
};

export const Stats: Story = {
  render: () => (
    <div className="grid max-w-3xl grid-cols-2 gap-8 sm:grid-cols-4">
      <Stat label="Works" value="24" />
      <Stat label="Creatives" value="9" />
      <Stat label="Unsourced" value="2" tone="loss" />
      <Stat label="Documented links" value="7" tone="gain" />
    </div>
  ),
};

export const Annotations: Story = {
  render: () => (
    <div className="flex max-w-md flex-col gap-5">
      <Annotation index={1} title="Material · documented" leader>
        Both pieces use a single bent frame; dates come from museum records.
      </Annotation>
      <Annotation index={2} title="Teaching link · documented" leader>
        Student and teacher at the same school, recorded in an authority file.
      </Annotation>
      <Annotation index={3} title="Shared restraint · thematic" leader>
        An interpretation, not a recorded influence.
      </Annotation>
    </div>
  ),
};

export const SemanticColours: Story = {
  render: () => (
    <div className="flex max-w-2xl flex-col gap-4">
      <div className="flex flex-wrap gap-2">
        <Badge className="bg-info-subtle text-info border-info">Info</Badge>
        <Badge className="bg-success-subtle text-success border-success">Success</Badge>
        <Badge className="bg-warning-subtle text-foreground border-warning">Warning</Badge>
        <Badge className="bg-danger-subtle text-danger border-danger">Danger</Badge>
      </div>
      <div className="grid grid-cols-2 gap-4">
        <div
          className="text-gain bg-hatch h-16 border"
          aria-label="Documented (hatched)"
          role="img"
        />
        <div
          className="text-loss bg-hatch-cross h-16 border"
          aria-label="Unsupported (cross-hatched)"
          role="img"
        />
      </div>
      <p className="text-muted-foreground text-sm">
        Positive and negative states use colour plus a pattern, so they still read in black and
        white.
      </p>
    </div>
  ),
};

export const Placeholders: Story = {
  render: () => (
    <div className="grid max-w-3xl gap-6 sm:grid-cols-2">
      <Placeholder label="Relation graph" className="h-48" />
      <Placeholder label="Image unavailable" className="h-48" />
    </div>
  ),
};

export const ButtonsAndLabels: Story = {
  render: () => (
    <div className="flex flex-col gap-4">
      <Eyebrow>Where next?</Eyebrow>
      <div className="flex flex-wrap gap-3">
        <Button variant="outline">
          Compare works <ArrowUpRight />
        </Button>
        <Button>Ask a follow-up</Button>
        <Button variant="ghost">Open evidence</Button>
      </div>
    </div>
  ),
};

// A sketch of a comparison screen, composed only from shared components.
const trace = (offset: number) =>
  Array.from({ length: 60 }, (_, i) => {
    const x = (i / 59) * 100;
    const y = 50 + 30 * Math.sin(i / 6 + offset) + 8 * Math.sin(i / 2.3);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(' ');

export const SampleScreen: Story = {
  name: 'Sample screen: comparison',
  parameters: { layout: 'fullscreen' },
  render: () => (
    <div className="mx-auto max-w-5xl">
      <header className="flex items-center justify-between border-b px-6 py-4">
        <p className="font-semibold tracking-tight">PORTFOLIO 27</p>
        <nav className="label-mono flex gap-6">
          <span>Discover</span>
          <span className="underline underline-offset-8">Compare</span>
          <span className="text-muted-foreground">Connect</span>
          <span className="text-muted-foreground">Curate</span>
        </nav>
        <Badge variant="outline">Demo mode</Badge>
      </header>
      <div className="grid md:grid-cols-[1fr_2fr]">
        <aside className="flex flex-col gap-6 border-b p-6 md:border-r md:border-b-0">
          <div>
            <Eyebrow>Selection</Eyebrow>
            <p className="mt-1 text-sm">2 subjects · 6 works · sample data</p>
          </div>
          <div className="grid grid-cols-2 gap-6">
            <Stat label="Facts" value="12" />
            <Stat label="Unknown" value="3" tone="loss" />
          </div>
          <div className="flex flex-col gap-4">
            <Eyebrow>What differs</Eyebrow>
            <Annotation index={1} title="Material">
              Tubular steel vs bent plywood.
            </Annotation>
            <Annotation index={2} title="Period">
              1925–1926 vs 1954.
            </Annotation>
            <Annotation index={3} title="Principle · thematic">
              Lightness through a single continuous form.
            </Annotation>
          </div>
          <Button variant="outline" className="self-start">
            Open evidence <ArrowUpRight />
          </Button>
        </aside>
        <main className="flex flex-col gap-6 p-6">
          <h1 className="text-4xl font-semibold">Subject A vs subject B</h1>
          <Placeholder label="Works side by side" className="h-64" />
          <LineChartFrame title="Works per decade" xLabel="Decade" yLabel="Count">
            <svg
              aria-hidden
              viewBox="0 0 100 100"
              preserveAspectRatio="none"
              className="absolute inset-0 size-full"
            >
              <polyline
                points={trace(0)}
                fill="none"
                stroke="var(--ink)"
                strokeWidth="1"
                vectorEffect="non-scaling-stroke"
              />
              <polyline
                points={trace(0.25)}
                fill="none"
                stroke="var(--reference)"
                strokeWidth="1"
                strokeDasharray="4 3"
                vectorEffect="non-scaling-stroke"
              />
            </svg>
          </LineChartFrame>
        </main>
      </div>
    </div>
  ),
};
