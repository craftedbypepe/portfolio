// Mosaic Phase 4 technical harness. Functional layout on the sketch theme; final design belongs to Phase 5.
import { ModeBadge } from '@portfolio/demo/react';
import { Surface } from '@portfolio/genui/react';
import { SIDE_SCENARIOS, SIGNATURE_JOURNEY } from '@portfolio/mosaic-core';
import { Button, Eyebrow, Panel } from '@portfolio/ui';
import { useEffect, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router';
import { MOSAIC_RENDERERS } from './renderers';
import { runtime, useMosaic } from './store';

const ENTRIES = [
  { label: 'Bauhaus', message: 'Show me Bauhaus', note: 'Movement · 1919–1933' },
  { label: 'Marcel Breuer', message: 'Tell me about Marcel Breuer', note: 'Designer' },
  { label: 'Albers', message: 'Albers', note: 'Ambiguous on purpose' },
];

export function App() {
  const {
    surface,
    streaming,
    announcement,
    recordedAt,
    lastRouting,
    history,
    ask,
    act,
    back,
    reset,
  } = useMosaic();
  const [text, setText] = useState('');
  const [params] = useSearchParams();
  // Harness convenience for screenshots and demos: ?play=N replays the first N journey steps on load.
  useEffect(() => {
    const n = Math.min(Number(params.get('play') ?? 0), SIGNATURE_JOURNEY.length);
    if (!n) return;
    // Tooling (screenshots) waits until this clears.
    document.documentElement.dataset['ready'] = 'false';
    void (async () => {
      for (const m of SIGNATURE_JOURNEY.slice(0, n)) await ask(m);
      document.documentElement.dataset['ready'] = 'true';
    })();
    // Run once on load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!text.trim() || streaming) return;
    void ask(text);
    setText('');
  };

  return (
    <div className="mx-auto flex min-h-dvh max-w-6xl flex-col">
      <a href="#workspace" className="sr-only focus:not-sr-only focus:p-2">
        Skip to workspace
      </a>
      <header className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3 sm:px-6">
        <h1 className="font-semibold tracking-tight">MOSAIC</h1>
        <p className="label-mono text-muted-foreground">
          Phase 4 technical harness · fixture data, not verified
        </p>
        <nav aria-label="History" className="flex gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={back}
            disabled={!history.length || streaming}
          >
            Back
          </Button>
          <Button variant="ghost" size="sm" onClick={reset} disabled={streaming}>
            Reset
          </Button>
        </nav>
      </header>

      <div className="grid flex-1 gap-0 md:grid-cols-[18rem_1fr]">
        <aside
          className="flex flex-col gap-6 border-b p-4 sm:p-6 md:border-r md:border-b-0"
          aria-label="Start points"
        >
          <form onSubmit={submit} className="flex flex-col gap-2">
            <label htmlFor="ask" className="label-mono">
              Ask Mosaic
            </label>
            <input
              id="ask"
              value={text}
              onChange={(e) => setText(e.target.value)}
              maxLength={500}
              placeholder="e.g. Tell me about Marcel Breuer"
              className="border-input bg-background w-full border px-3 py-2"
            />
            <Button type="submit" disabled={streaming}>
              Ask
            </Button>
          </form>
          <div className="flex flex-col gap-2">
            <Eyebrow>Entries</Eyebrow>
            {ENTRIES.map((e) => (
              <Button
                key={e.label}
                variant="outline"
                className="h-auto justify-start whitespace-normal py-2 text-left"
                onClick={() => void ask(e.message)}
                disabled={streaming}
              >
                <span>
                  {e.label}
                  <span className="text-muted-foreground block text-xs">{e.note}</span>
                </span>
              </Button>
            ))}
          </div>
          <div className="flex flex-col gap-2">
            <Eyebrow>Signature journey</Eyebrow>
            <ol className="flex flex-col gap-1">
              {[
                ...SIGNATURE_JOURNEY,
                ...SIDE_SCENARIOS,
                'Sort by date',
                'Where did that come from?',
              ].map((m) => (
                <li key={m}>
                  <Button
                    variant="link"
                    className="h-auto p-0 text-left whitespace-normal"
                    onClick={() => void ask(m)}
                    disabled={streaming}
                  >
                    {m}
                  </Button>
                </li>
              ))}
            </ol>
          </div>
          {lastRouting && (
            <p className="label-mono text-muted-foreground" data-testid="routing">
              Intent: {lastRouting.intent} · agent call:{' '}
              {lastRouting.agentCall ? 'yes' : 'no (local)'}
            </p>
          )}
        </aside>

        <main id="workspace" className="min-w-0 p-4 sm:p-6">
          {surface ? (
            <Surface
              spec={surface}
              registry={runtime.registry}
              renderers={MOSAIC_RENDERERS}
              streaming={streaming}
              announcement={announcement}
              onAction={(a, p) => void act(a, p)}
              badge={<ModeBadge mode="recorded" {...(recordedAt ? { recordedAt } : {})} />}
            />
          ) : (
            <Panel label="Start">
              <h2 className="text-2xl font-semibold">Explore design history</h2>
              <p className="mt-2">
                Pick an entry or a journey step. Every answer here is a recorded demo built from a
                small fixture fact set.
              </p>
              <p role="status" aria-live="polite" className="sr-only">
                {announcement}
              </p>
            </Panel>
          )}
        </main>
      </div>
    </div>
  );
}
