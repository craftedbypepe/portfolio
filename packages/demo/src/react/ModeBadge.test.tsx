// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { ModeBadge } from './index.js';

it('labels recorded surfaces visibly, with their date', () => {
  render(<ModeBadge mode="recorded" recordedAt="2026-12-01" />);
  expect(screen.getByText('Recorded demo · recorded 2026-12-01').getAttribute('data-mode')).toBe(
    'recorded',
  );
});
