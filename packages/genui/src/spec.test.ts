/* eslint-disable @typescript-eslint/no-explicit-any -- mutations deliberately break the typed contract */
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createRuntime, defineComponent, registryPrompt } from './index.js';
import { deepSpec, mutate, src, validSpec } from './test/fixtures.js';

const rt = createRuntime();
const codes = (input: unknown) => {
  const r = rt.validate(input);
  return r.ok ? [] : r.issues.map((i) => i.code);
};

describe('validate', () => {
  it('accepts a valid spec', () => {
    expect(rt.validate(validSpec()).ok).toBe(true);
  });

  it.each([
    ['unknown component', (s: any) => (s.nodes[1].type = 'Script'), 'unknown_component'],
    [
      'html in text',
      (s: any) => (s.nodes[1].props.text = 'Hi <img src=x onerror=alert(1)>'),
      'html_tag_not_allowed',
    ],
    [
      'script url in text',
      (s: any) => (s.nodes[1].props.text = 'see javascript:alert(1)'),
      'script_url_in_text',
    ],
    ['control characters', (s: any) => (s.nodes[1].props.text = 'a\u0007b'), 'control_chars'],
    ['extra prop (onClick)', (s: any) => (s.nodes[1].props.onClick = 'x'), 'unrecognized_keys'],
    ['style prop', (s: any) => (s.nodes[1].props.style = { color: 'red' }), 'unrecognized_keys'],
    [
      'http image',
      (s: any) => (s.nodes[3].props.items[0].image.url = 'http://upload.wikimedia.org/a.jpg'),
      'url_not_allowlisted',
    ],
    [
      'non-allowlisted host',
      (s: any) => (s.nodes[3].props.items[0].image.url = 'https://evil.example/a.jpg'),
      'url_not_allowlisted',
    ],
    [
      'credentials in url',
      (s: any) => (s.nodes[3].props.items[0].image.url = 'https://u:p@upload.wikimedia.org/a.jpg'),
      'url_not_allowlisted',
    ],
    ['dangling child', (s: any) => s.nodes[0].children.push('ghost'), 'dangling_child'],
    ['child on a leaf', (s: any) => (s.nodes[1].children = ['cmp']), 'child_not_allowed'],
    [
      'cycle',
      (s: any) => (
        (s.nodes[0].props.label = 'x'),
        s.nodes.push({
          id: 'loop',
          type: 'Stack',
          props: { direction: 'vertical' },
          children: ['root'],
        }),
        s.nodes[0].children.push('loop')
      ),
      'cycle',
    ],
    [
      'orphan',
      (s: any) => s.nodes.push({ id: 'lost', type: 'Text', props: { text: 'x', tone: 'body' } }),
      'orphan',
    ],
    ['missing root', (s: any) => (s.root = 'nope'), 'missing_root'],
    ['duplicate id', (s: any) => s.nodes.push({ ...s.nodes[1] }), 'duplicate_id'],
    [
      'unresolved source',
      (s: any) => (s.nodes[2].props.rows[0].sourceRef = 'src_missing'),
      'unresolved_source',
    ],
    [
      'undeclared action kind',
      (s: any) => (s.actions[0].kind = 'delete_everything'),
      'unknown_action_kind',
    ],
    [
      'action not allowed on component',
      (s: any) => (s.actions[0].kind = 'clarify_answer'),
      'action_not_allowed',
    ],
    [
      'navigate without route',
      (s: any) =>
        s.actions.push({ id: 'nav', kind: 'navigate_internal', componentId: 'cmp', label: 'Go' }),
      'action_not_allowed',
    ],
    [
      'external route',
      (s: any) =>
        s.actions.push({
          id: 'nav',
          kind: 'navigate_internal',
          componentId: 'cmp',
          label: 'Go',
          route: 'https://evil.example',
        }),
      'invalid_format',
    ],
  ])('rejects %s', (_name, fn, code) => {
    expect(codes(mutate(fn))).toContain(code);
  });

  it('rejects specs deeper than the limit', () => {
    expect(codes(deepSpec(8))).toContain('too_deep');
    expect(rt.validate(deepSpec(6)).ok).toBe(true);
  });

  it('rejects oversize input before parsing it', () => {
    expect(codes('x'.repeat(40_000))).toEqual(['too_large']);
  });
});

describe('provenance (SF-05)', () => {
  it('FE-08: rejects a SourceReference to a null or gap source', () => {
    for (const availability of ['null', 'gap'] as const) {
      const spec = mutate((s) => (s.sources[0] = src('src_dates', { availability })));
      expect(codes(spec)).toContain('source_unavailable');
    }
  });

  it('tone "fact" needs a tool_fact source', () => {
    const untrusted = mutate((s) => {
      s.nodes[1].props = { text: 'Founded in 1919.', tone: 'fact', sourceRef: 'src_web' };
      s.sources.push(src('src_web', { trust: 'retrieved_untrusted' }));
    });
    expect(codes(untrusted)).toContain('fact_without_tool_source');
    const unsourced = mutate(
      (s) => (s.nodes[1].props = { text: 'Founded in 1919.', tone: 'fact' }),
    );
    expect(codes(unsourced)).toContain('fact_without_tool_source');
    const sourced = mutate(
      (s) =>
        (s.nodes[1].props = { text: 'Founded in 1919.', tone: 'fact', sourceRef: 'src_dates' }),
    );
    expect(rt.validate(sourced).ok).toBe(true);
  });

  it('comparison fact values need a tool_fact row source', () => {
    const spec = mutate((s) => (s.sources[0].trust = 'model_inference'));
    expect(codes(spec)).toContain('fact_without_tool_source');
  });

  it('accepts scope, period and entity ids on sources (rubric rule 1)', () => {
    const spec = mutate(
      (s) =>
        (s.sources[0] = src('src_dates', {
          entityIds: ['Q124354', 'ulan:500016464'],
          scope: { country: 'ES', city: 'Valencia' },
          period: { from: '2024', to: '2024' },
        })),
    );
    expect(rt.validate(spec).ok).toBe(true);
  });
});

describe('pipeline', () => {
  it('passes a valid spec unchanged', () => {
    const r = rt.pipeline(validSpec(), null);
    expect(r.outcome).toBe('pass');
    expect(r.spec).toEqual(validSpec());
  });

  it('repairs by removing, never by inventing', () => {
    const r = rt.pipeline(
      mutate((s) => {
        s.nodes[3].props.items[0].image.url = 'https://evil.example/a.jpg';
        s.actions.push({ id: 'bad', kind: 'clarify_answer', componentId: 'cmp', label: 'x' });
      }),
      null,
    );
    expect(r.outcome).toBe('repair');
    expect(r.repairs).toEqual(expect.arrayContaining(['drop_gallery_items×1', 'drop_actions×1']));
    const json = JSON.stringify(r.spec);
    expect(json).not.toContain('evil.example');
    expect(r.spec.sources).toEqual(validSpec().sources);
  });

  it('downgrades an unsupported fact label instead of inventing a source', () => {
    const r = rt.pipeline(
      mutate((s) => (s.nodes[1].props = { text: 'Founded in 1919.', tone: 'fact' })),
      null,
    );
    expect(r.outcome).toBe('repair');
    expect(r.spec.nodes.find((n) => n.id === 'intro')?.props['tone']).toBe('interpretation');
    expect(r.repairs).toContain('downgrade_fact_tone');
  });

  it('drops a SourceReference to a gap source (FE-08) and keeps the rest', () => {
    const r = rt.pipeline(
      mutate((s) => {
        s.sources.push(src('src_gap', { availability: 'gap' }));
        s.nodes[4].props.sourceRef = 'src_gap';
      }),
      null,
    );
    expect(r.outcome).toBe('repair');
    expect(r.spec.nodes.some((n) => n.type === 'SourceReference')).toBe(false);
  });

  it('coerces numeric strings in charts', () => {
    const r = rt.pipeline(
      mutate((s) => {
        s.nodes[0].children.push('chart');
        s.nodes.push({
          id: 'chart',
          type: 'Chart',
          props: {
            title: 'Works per decade',
            kind: 'bar',
            unit: 'works',
            series: [
              {
                label: 'All',
                points: [
                  { x: '1920s', y: '4' },
                  { x: '1930s', y: 2 },
                ],
              },
            ],
            sourceRef: 'src_dates',
            textAlternative: 'Four works in the 1920s, two in the 1930s.',
          },
        });
      }),
      null,
    );
    expect(r.outcome).toBe('repair');
    expect(r.repairs).toContain('coerce_number');
  });

  it('falls back and keeps the previous surface when repair would drop too much', () => {
    const prev = validSpec();
    const r = rt.pipeline(
      mutate((s) => {
        for (const n of s.nodes.slice(1, 4)) n.type = 'Unknown';
      }),
      prev,
    );
    expect(r.outcome).toBe('fallback');
    expect(r.reason).toBe('repair_would_drop_too_much');
    expect(r.retainedPrevious).toBe(true);
    expect(r.spec).toBe(prev);
  });

  it('drop-rule floor: a two-block surface keeps its surviving block (SA-SHR-06)', () => {
    const r = rt.pipeline(
      mutate((s) => {
        s.nodes = [
          {
            id: 'root',
            type: 'Stack',
            props: { direction: 'vertical' },
            children: ['intro', 'odd'],
          },
          { id: 'intro', type: 'Text', props: { text: 'Kept.', tone: 'body' } },
          { id: 'odd', type: 'RelationGraph', props: {} },
        ];
        s.actions = [];
      }),
      null,
    );
    expect(r.outcome).toBe('repair');
    expect(r.spec.root).toBe('intro');
  });

  it('falls back to safe text when there is no previous surface', () => {
    const r = rt.pipeline('{not json', null, { surfaceId: 'main', revision: 3 });
    expect(r.outcome).toBe('fallback');
    expect(r.reason).toBe('unparseable_json');
    expect(r.spec.nodes[0]?.props['tone']).toBe('unavailable');
    expect(rt.validate(r.spec).ok).toBe(true);
  });

  it('never returns a spec that fails validation', () => {
    const inputs = [
      validSpec(),
      deepSpec(9),
      mutate((s) => (s.nodes[0].children = ['ghost'])),
      mutate((s) => (s.sources = [])),
      mutate((s) => (s.nodes = [])),
      null,
      42,
      '[]',
    ];
    for (const input of inputs) expect(rt.validate(rt.pipeline(input, null).spec).ok).toBe(true);
  });
});

describe('registry extensions (SF-08)', () => {
  const EntityProfile = defineComponent({
    type: 'EntityProfile',
    version: '0.1.0',
    description: 'One creative or work, with sources.',
    useWhen: 'Understand intent.',
    avoidWhen: 'Several entities.',
    role: 'primary',
    children: 'none',
    actions: ['select', 'pin'],
    props: (c) => z.strictObject({ name: c.label, summary: c.text, sourceRef: c.sourceRef }),
  });
  const ext = createRuntime({
    extensions: [EntityProfile],
    actions: { pin: z.strictObject({ itemId: z.string().max(64) }) },
  });
  const withProfile = (props: object) =>
    mutate((s) => {
      s.nodes[0].children.push('ent');
      s.nodes.push({ id: 'ent', type: 'EntityProfile', props });
      s.actions.push({ id: 'a_pin', kind: 'pin', componentId: 'ent', label: 'Pin' });
    });

  it('validates domain components exactly like core ones', () => {
    expect(
      ext.validate(
        withProfile({ name: 'Marcel Breuer', summary: 'Designer.', sourceRef: 'src_dates' }),
      ).ok,
    ).toBe(true);
    const bad = ext.validate(
      withProfile({ name: '<b>x</b>', summary: 'Designer.', sourceRef: 'src_dates' }),
    );
    expect(bad.ok).toBe(false);
    expect(rt.validate(withProfile({ name: 'x', summary: 'y', sourceRef: 'src_dates' })).ok).toBe(
      false,
    );
  });

  it('refuses to replace core components or redefine core actions', () => {
    expect(() => createRuntime({ extensions: [{ ...EntityProfile, type: 'Text' }] })).toThrow(
      /replace/,
    );
    expect(() => createRuntime({ actions: { select: z.strictObject({}) } })).toThrow(
      /already defined/,
    );
    expect(() => createRuntime({ extensions: [EntityProfile] })).toThrow(/unknown action "pin"/);
  });

  it('describes extensions to the model', () => {
    expect(registryPrompt(ext.registry)).toContain('- EntityProfile (primary, version 0.1.0):');
    expect(registryPrompt(ext.registry)).not.toContain('EntityProfile@');
    expect(registryPrompt(ext.registry)).not.toContain('Props:');
  });

  it('can include each component props as JSON Schema for a live model', () => {
    const prompt = registryPrompt(ext.registry, { props: true });
    const line = prompt.split('\n').find((l) => l.startsWith('  Props:') && l.includes('summary'));
    const schema = JSON.parse((line ?? '').replace('  Props: ', '')) as {
      required: string[];
      additionalProperties: boolean;
    };
    expect(schema.required).toEqual(expect.arrayContaining(['name', 'summary', 'sourceRef']));
    expect(schema.additionalProperties).toBe(false);
  });
});
