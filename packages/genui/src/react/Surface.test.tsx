// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import axe from 'axe-core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRuntime, type UISpec } from '../index.js';
import { mutate, validSpec } from '../test/fixtures.js';
import { Surface } from './index.js';

const rt = createRuntime();
afterEach(cleanup);

const renderSpec = (spec: UISpec, props: Partial<Parameters<typeof Surface>[0]> = {}) =>
  render(<Surface spec={spec} registry={rt.registry} onAction={vi.fn()} {...props} />);

const axeViolations = async (el: Element) => {
  // jsdom has no layout, so colour contrast is checked in the browser suite instead.
  const r = await axe.run(el, { rules: { 'color-contrast': { enabled: false } } });
  return r.violations.map((v) => `${v.id}: ${v.nodes.length}`);
};

describe('Surface (trusted renderer)', () => {
  it('renders every core block of a valid spec with 0 axe violations', async () => {
    const { container } = renderSpec(validSpec());
    expect(screen.getByRole('heading', { level: 2, name: 'compare' })).toBeTruthy();
    expect(screen.getByRole('table')).toBeTruthy();
    expect(container.querySelectorAll('[data-type]')).toHaveLength(5);
    expect(await axeViolations(container)).toEqual([]);
  });

  it('never renders unregistered types, even if an invalid spec slips through', () => {
    const forged = mutate((s) => {
      s.nodes[1].type = 'Script';
      s.nodes[1].props = { text: '<img src=x onerror=alert(1)>' };
    }) as UISpec;
    const { container } = renderSpec(forged);
    expect(container.querySelector('[data-type="Script"]')).toBeNull();
    expect(container.innerHTML).not.toContain('onerror');
  });

  it('shows images as placeholders by default and drops non-allowlisted URLs', () => {
    const { container } = renderSpec(
      mutate((s) => (s.nodes[3].props.items[1].image.url = 'https://evil.example/b.jpg')) as UISpec,
      { images: 'load' },
    );
    const srcs = [...container.querySelectorAll('img')].map((i) => i.getAttribute('src'));
    expect(srcs).toEqual(['https://upload.wikimedia.org/wikipedia/commons/a/a1/One.jpg']);
    cleanup();
    expect(renderSpec(validSpec()).container.querySelectorAll('img')).toHaveLength(0);
  });

  it('sends declared actions with item-level payloads, and disables them while streaming', () => {
    const onAction = vi.fn();
    const { rerender } = renderSpec(validSpec(), { onAction });
    fireEvent.click(screen.getAllByRole('button', { name: 'Open work' })[1]!);
    expect(onAction).toHaveBeenCalledWith(expect.objectContaining({ id: 'a_open' }), {
      itemId: 'w2',
    });
    rerender(<Surface spec={validSpec()} registry={rt.registry} onAction={onAction} streaming />);
    expect(
      (screen.getByRole('button', { name: 'Add a subject' }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(document.querySelector('[aria-busy="true"]')).not.toBeNull();
  });

  it('moves focus to the heading only when the composition changes, never while streaming', () => {
    const { rerender } = renderSpec(validSpec());
    expect(document.activeElement).toBe(document.body);
    const timeline: UISpec = {
      ...validSpec(),
      revision: 2,
      intent: { label: 'chronology', confidence: 'high' },
      root: 'tl',
      nodes: [
        {
          id: 'tl',
          type: 'Timeline',
          props: {
            title: 'Dates',
            events: [{ id: 'e1', date: '1925', label: 'Chair', sourceRef: 'src_dates' }],
          },
        },
      ],
      actions: [],
    };
    rerender(<Surface spec={timeline} registry={rt.registry} onAction={vi.fn()} streaming />);
    expect(document.activeElement).toBe(document.body);
    act(() => rerender(<Surface spec={timeline} registry={rt.registry} onAction={vi.fn()} />));
    expect(document.activeElement).toBe(
      screen.getByRole('heading', { level: 2, name: 'chronology' }),
    );
    // Same composition, new revision: focus stays where the user put it.
    screen.getByRole('heading', { level: 2 }).blur();
    rerender(
      <Surface spec={{ ...timeline, revision: 3 }} registry={rt.registry} onAction={vi.fn()} />,
    );
    expect(document.activeElement).toBe(document.body);
  });

  it('announces updates through a polite live region', () => {
    renderSpec(validSpec(), {
      announcement: 'Update interrupted. Your previous view is unchanged.',
    });
    expect(screen.getByRole('status').textContent).toBe(
      'Update interrupted. Your previous view is unchanged.',
    );
  });

  it('labels epistemic tones in text, not colour alone', () => {
    const spec = mutate(
      (s) => (s.nodes[1].props = { text: 'Attribution is contested.', tone: 'disputed' }),
    ) as UISpec;
    renderSpec(spec);
    expect(screen.getByText('Disputed')).toBeTruthy();
  });
});
