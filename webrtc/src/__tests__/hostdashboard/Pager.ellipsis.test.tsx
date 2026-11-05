import { render, screen } from '@testing-library/react';

import { Pager } from '../../components/SuperAdmin/hostChrome';

/** Page numbers in the order drawn, with "…" where pages are skipped. */
function strip() {
  return Array.from(document.querySelectorAll('[data-pager-item]')).map((el) => el.textContent);
}

describe('Pager', () => {
  it('draws every page unless asked for gaps', () => {
    render(<Pager page={0} pageCount={6} onChange={() => {}} />);
    expect(strip()).toEqual(['‹', '1', '2', '3', '4', '5', '6', '›']);
  });

  it('shows the first pages, a gap and the last, like option A', () => {
    render(<Pager page={0} pageCount={6} onChange={() => {}} ellipsis />);
    expect(strip()).toEqual(['‹', '1', '2', '3', '…', '6', '›']);
    expect(screen.getByRole('button', { name: 'Page 1' })).toHaveAttribute('aria-current', 'page');
  });

  it('keeps the last pages together near the end', () => {
    render(<Pager page={5} pageCount={6} onChange={() => {}} ellipsis />);
    expect(strip()).toEqual(['‹', '1', '…', '4', '5', '6', '›']);
  });

  it('puts the current page between gaps in the middle', () => {
    render(<Pager page={4} pageCount={10} onChange={() => {}} ellipsis />);
    expect(strip()).toEqual(['‹', '1', '…', '4', '5', '6', '…', '10', '›']);
  });

  it('draws the same strip at the large size', () => {
    render(<Pager page={4} pageCount={10} onChange={() => {}} ellipsis size="large" />);
    expect(strip()).toEqual(['‹', '1', '…', '4', '5', '6', '…', '10', '›']);
    expect(screen.getByRole('button', { name: 'Page 5' })).toHaveAttribute('aria-current', 'page');
  });

  it('needs no gap when every page fits', () => {
    render(<Pager page={2} pageCount={5} onChange={() => {}} ellipsis />);
    expect(strip()).toEqual(['‹', '1', '2', '3', '4', '5', '›']);
  });
});
