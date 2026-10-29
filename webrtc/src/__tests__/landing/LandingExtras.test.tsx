import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { LandingMascot, LandingPromos, PracticeAreaTiles } from '../../components/Landing/LandingExtras';
import {
  OBJECTION_KEYS, OBJECTION_LINES, REINFORCEMENT_KEYS, REINFORCEMENT_LINE, STARE_LINE, STARE_MS, pickLine,
} from '../../components/Landing/landingTips';
import { APRIL_TIPS } from '../../components/Landing/landingTips';
import { NEW_YEAR_TIP, PAROL_TIP } from '../../components/Landing/seasonal';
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

describe('landing mascot asides', () => {
  const press = (keys: string[], target: Window | Element = window) =>
    keys.forEach((key) => fireEvent.keyDown(target, { key }));
  const bubble = () => screen.getByTestId('landing-mascot-tip').textContent ?? '';
  const mascot = () => screen.getByRole('button', { name: /Boop the mascot/ });

  afterEach(() => jest.useRealTimers());

  it('picks a random line, never the previous one', () => {
    expect(pickLine(['a', 'b', 'c'], 'a', () => 0)).toBe('b');
    expect(pickLine(['a', 'b', 'c'], 'a', () => 0.99)).toBe('c');
    expect(pickLine(['only'], 'only')).toBe('only');
  });

  it('says a line after up, right, down, down, down, a different one next time, then goes back to tips', () => {
    jest.useFakeTimers();
    render(<LandingMascot />);
    const tip = bubble();
    press(OBJECTION_KEYS);
    const first = bubble();
    expect(OBJECTION_LINES).toContain(first);
    press(OBJECTION_KEYS);
    expect(OBJECTION_LINES).toContain(bubble());
    expect(bubble()).not.toBe(first);
    act(() => { jest.advanceTimersByTime(4100); });
    expect(bubble()).toBe(tip);
  });

  it('sends for reinforcements after up, down, right, left, up', () => {
    render(<LandingMascot />);
    press(REINFORCEMENT_KEYS);
    expect(bubble()).toBe(REINFORCEMENT_LINE);
  });

  it('ignores keys typed into a field and keys in the wrong order', () => {
    render(
      <>
        <input aria-label="search" />
        <LandingMascot />
      </>,
    );
    const tip = bubble();
    press(OBJECTION_KEYS, screen.getByLabelText('search'));
    press(['ArrowUp', 'ArrowDown', 'ArrowRight', 'ArrowDown', 'ArrowDown']);
    expect(bubble()).toBe(tip);
  });

  it('remarks on a pointer resting still on the mascot, not one that moves or leaves', () => {
    jest.useFakeTimers();
    render(<LandingMascot />);
    fireEvent.mouseEnter(mascot());
    act(() => { jest.advanceTimersByTime(STARE_MS - 1000); });
    fireEvent.mouseMove(mascot());
    act(() => { jest.advanceTimersByTime(STARE_MS - 1000); });
    expect(bubble()).not.toBe(STARE_LINE);
    fireEvent.mouseLeave(mascot());
    act(() => { jest.advanceTimersByTime(STARE_MS); });
    expect(bubble()).not.toBe(STARE_LINE);
    fireEvent.mouseEnter(mascot());
    act(() => { jest.advanceTimersByTime(STARE_MS); });
    expect(bubble()).toBe(STARE_LINE);
  });
});

describe('landing mascot seasons', () => {
  afterEach(() => jest.useRealTimers());
  const at = (y: number, m: number, d: number) => jest.useFakeTimers().setSystemTime(new Date(y, m, d, 12));
  const bubble = () => screen.getByTestId('landing-mascot-tip').textContent ?? '';

  it('opens with the seasonal tip once, then the normal rotation', () => {
    at(2026, 11, 20);
    render(<LandingMascot />);
    expect(bubble()).toBe(PAROL_TIP);
    fireEvent.click(screen.getByRole('button', { name: /Boop the mascot/ }));
    expect(bubble()).not.toBe(PAROL_TIP);
  });

  it('greets the new year, and uses the legalese tips on 1 April', () => {
    at(2027, 0, 1);
    const { unmount } = render(<LandingMascot />);
    expect(bubble()).toBe(NEW_YEAR_TIP);
    unmount();
    at(2026, 3, 1);
    render(<LandingMascot />);
    expect(APRIL_TIPS).toContain(bubble());
  });

  it('says nothing special on an ordinary day', () => {
    at(2026, 5, 10);
    render(<LandingMascot />);
    expect([PAROL_TIP, NEW_YEAR_TIP]).not.toContain(bubble());
    expect(APRIL_TIPS).not.toContain(bubble());
  });
});
