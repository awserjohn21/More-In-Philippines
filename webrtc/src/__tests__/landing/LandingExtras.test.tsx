import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { LandingMascot, LandingPromos, PracticeAreaTiles } from '../../components/Landing/LandingExtras';
import { OBJECTION_KEYS, OBJECTION_LINE } from '../../components/Landing/landingTips';
import { areaCounts } from '../../components/Landing/areaCounts';
import type { Lawyer } from '../../components/Client/Lawyers/LawyerCard';

const mockNavigate = jest.fn();
jest.mock('react-router-dom', () => ({
  ...jest.requireActual('react-router-dom'),
  useNavigate: () => mockNavigate,
}));

const lawyer = (id: string, specialization: string[]): Lawyer => ({ id, name: `L${id}`, image: '', specialization });
const LAWYERS = [
  lawyer('1', ['Family law', 'Labor law']),
  lawyer('2', ['Family law']),
  lawyer('3', ['Criminal law', 'Family law', 'Family law']),
];

const renderExtras = (onPickArea = jest.fn(), lawyers = LAWYERS) =>
  render(
    <MemoryRouter>
      <PracticeAreaTiles lawyers={lawyers} onPickArea={onPickArea} />
      <LandingPromos layout="stack" />
    </MemoryRouter>,
  );

beforeEach(() => mockNavigate.mockReset());

describe('areaCounts', () => {
  it('counts each lawyer once per area, most lawyers first, then by name', () => {
    expect(areaCounts(LAWYERS)).toEqual([
      { area: 'Family law', count: 3 },
      { area: 'Criminal law', count: 1 },
      { area: 'Labor law', count: 1 },
    ]);
  });

  it('keeps at most eight tiles', () => {
    const many = Array.from({ length: 12 }, (_, i) => lawyer(String(i), [`Area ${i}`]));
    expect(areaCounts(many)).toHaveLength(8);
  });
});

describe('Landing tiles and promos', () => {
  it('filters the list by the tile that was picked', () => {
    const onPickArea = jest.fn();
    renderExtras(onPickArea);
    fireEvent.click(screen.getByRole('button', { name: 'Show Family law lawyers (3)' }));
    expect(onPickArea).toHaveBeenCalledWith('Family law');
  });

  it('hides the practice-area section when no lawyer lists an area', () => {
    renderExtras(jest.fn(), [lawyer('1', [])]);
    expect(screen.queryByText('Browse by practice area')).not.toBeInTheDocument();
    expect(screen.getByText('Need free legal help?')).toBeInTheDocument();
  });

  it('sends Pro Bono visitors to sign up or log in, and lawyers to apply', () => {
    renderExtras();
    fireEvent.click(screen.getByRole('button', { name: /Need free legal help\?/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Log in' }));
    fireEvent.click(screen.getByRole('button', { name: /Are you a lawyer\?/ }));
    expect(mockNavigate.mock.calls.map((c) => c[0])).toEqual(['/signup', '/login', '/admin/signup']);
  });
});

describe('landing mascot sequence', () => {
  const press = (keys: string[], target: Window | Element = window) =>
    keys.forEach((key) => fireEvent.keyDown(target, { key }));

  it('says its line after up, right, down, down, down, then goes back to tips', () => {
    jest.useFakeTimers();
    render(<LandingMascot />);
    expect(screen.queryByText(OBJECTION_LINE)).not.toBeInTheDocument();
    press(OBJECTION_KEYS);
    expect(screen.getByTestId('landing-mascot-tip')).toHaveTextContent(OBJECTION_LINE);
    act(() => { jest.advanceTimersByTime(4100); });
    expect(screen.queryByText(OBJECTION_LINE)).not.toBeInTheDocument();
    jest.useRealTimers();
  });

  it('ignores keys typed into a field and keys in the wrong order', () => {
    render(
      <>
        <input aria-label="search" />
        <LandingMascot />
      </>,
    );
    press(OBJECTION_KEYS, screen.getByLabelText('search'));
    press(['ArrowUp', 'ArrowDown', 'ArrowRight', 'ArrowDown', 'ArrowDown']);
    expect(screen.queryByText(OBJECTION_LINE)).not.toBeInTheDocument();
  });
});
