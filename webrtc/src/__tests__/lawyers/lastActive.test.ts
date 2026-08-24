import { daysSince, lastActiveLabel } from '../../components/SuperAdmin/LawyerOnboarding/lastActive';

// Fixed "now" so day-boundary math is deterministic regardless of when the suite runs.
const NOW = new Date('2026-08-05T12:00:00.000Z').getTime();

describe('daysSince / lastActiveLabel', () => {
  let nowSpy: jest.SpyInstance<number, []>;

  beforeEach(() => {
    nowSpy = jest.spyOn(Date, 'now').mockReturnValue(NOW);
  });

  afterEach(() => {
    nowSpy.mockRestore();
  });

  it('returns null for daysSince(null), and "Never logged in" for lastActiveLabel(null)', () => {
    expect(daysSince(null)).toBeNull();
    expect(lastActiveLabel(null)).toBe('Never logged in');
  });

  it('treats a timestamp from later today as 0 days / "Today"', () => {
    const earlierToday = new Date(NOW - 3 * 60 * 60 * 1000).toISOString(); // 3h ago
    expect(daysSince(earlierToday)).toBe(0);
    expect(lastActiveLabel(earlierToday)).toBe('Today');
  });

  it('treats exactly 1 day ago as "1 day ago" (singular, not "1 days ago")', () => {
    const oneDayAgo = new Date(NOW - 24 * 60 * 60 * 1000).toISOString();
    expect(daysSince(oneDayAgo)).toBe(1);
    expect(lastActiveLabel(oneDayAgo)).toBe('1 day ago');
  });

  it('formats N days ago (plural) for N > 1', () => {
    const fiftyEightDaysAgo = new Date(NOW - 58 * 24 * 60 * 60 * 1000).toISOString();
    expect(daysSince(fiftyEightDaysAgo)).toBe(58);
    expect(lastActiveLabel(fiftyEightDaysAgo)).toBe('58 days ago');
  });

  it('rounds down within a day rather than up (23h59m ago is still "Today", not "1 day ago")', () => {
    const almostADayAgo = new Date(NOW - (24 * 60 * 60 * 1000 - 60 * 1000)).toISOString(); // 23h59m ago
    expect(daysSince(almostADayAgo)).toBe(0);
    expect(lastActiveLabel(almostADayAgo)).toBe('Today');
  });
});
