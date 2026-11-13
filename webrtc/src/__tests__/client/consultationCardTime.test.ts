import {
  READY_WINDOW_MS,
  cancelClosed,
  cancelDeadlineText,
  formatCardDay,
  formatJoinOpensAt,
  formatStartsIn,
  formatTimeRange,
} from '../../components/Client/consultationCardTime';

// Local-time constructors on purpose: the card shows the viewer's wall clock.
const at = (h: number, m: number, day = 9) => new Date(2026, 10, day, h, m);

describe('consultationCardTime', () => {
  it('opens the join window five minutes before the start', () => {
    expect(READY_WINDOW_MS).toBe(5 * 60 * 1000);
    expect(formatJoinOpensAt(at(12, 0))).toMatch(/^Join opens at 11:55\s?AM$/);
  });

  describe('cancelClosed', () => {
    // Built from UTC so the lock day is Philippine whatever TZ the test machine runs in.
    const pht = (day: number, h: number, m: number) => Date.UTC(2026, 10, day, h - 8, m);
    const iso = (ms: number) => new Date(ms).toISOString();
    const now = pht(13, 8, 30);

    it('closes for a session tomorrow early in the morning', () => {
      expect(cancelClosed(iso(pht(14, 2, 50)), now)).toBe(true);
    });

    it('closes for a session late tomorrow night', () => {
      expect(cancelClosed(iso(pht(14, 23, 30)), now)).toBe(true);
    });

    it('stays open for a session two days out from midnight', () => {
      expect(cancelClosed(iso(pht(15, 0, 0)), now)).toBe(false);
    });

    it('counts the day in Philippine time, not UTC', () => {
      expect(cancelClosed(iso(pht(14, 9, 0)), pht(13, 7, 0))).toBe(true);
    });

    it('stays open when the start time is missing or unparseable', () => {
      expect(cancelClosed(undefined, now)).toBe(false);
      expect(cancelClosed('not a date', now)).toBe(false);
    });

    describe('cancelDeadlineText', () => {
      it('names the last day, two days before the session', () => {
        expect(cancelDeadlineText(iso(pht(17, 9, 0)), now)).toBe('Last day to cancel: Sun, Nov 15.');
      });

      it('says today on the last day', () => {
        expect(cancelDeadlineText(iso(pht(15, 9, 0)), now)).toBe('Last day to cancel: today.');
      });

      it('names the Philippine date, not the UTC one', () => {
        expect(cancelDeadlineText(iso(pht(16, 3, 0)), pht(13, 7, 0))).toBe('Last day to cancel: Sat, Nov 14.');
      });

      it('gives nothing once Cancel is locked or the start is unknown', () => {
        expect(cancelDeadlineText(iso(pht(14, 23, 30)), now)).toBeNull();
        expect(cancelDeadlineText(undefined, now)).toBeNull();
      });
    });
  });

  describe('formatStartsIn', () => {
    it('counts minutes when the session is under an hour away', () => {
      expect(formatStartsIn(at(12, 0), at(11, 20))).toBe('Starts in 40 min');
      expect(formatStartsIn(at(12, 0), at(11, 56))).toBe('Starts in 4 min');
    });

    it('rounds a part-minute up so it never says "in 0 min" before the start', () => {
      expect(formatStartsIn(at(12, 0), new Date(at(11, 59).getTime() + 30_000))).toBe('Starts in 1 min');
    });

    it('uses hours and minutes when the session is later today', () => {
      expect(formatStartsIn(at(15, 30), at(12, 0))).toBe('Starts in 3 h 30 min');
      expect(formatStartsIn(at(15, 0), at(12, 0))).toBe('Starts in 3 h');
    });

    it('says the session is in progress once it has started', () => {
      expect(formatStartsIn(at(12, 0), at(12, 10))).toBe('In progress');
    });

    it('says nothing a day or more ahead, where the date already answers it', () => {
      expect(formatStartsIn(at(12, 0, 10), at(11, 0))).toBeNull();
    });
  });

  describe('formatCardDay', () => {
    it('names today and tomorrow, and always gives the date', () => {
      expect(formatCardDay(at(12, 0), at(9, 0))).toEqual({ relative: 'Today', date: 'Mon, Nov 9' });
      expect(formatCardDay(at(12, 0, 10), at(23, 0))).toEqual({ relative: 'Tomorrow', date: 'Tue, Nov 10' });
    });

    it('gives only the date further out, so 11/09 is never read as 11 September', () => {
      expect(formatCardDay(at(12, 0, 13), at(9, 0))).toEqual({ relative: null, date: 'Fri, Nov 13' });
    });

    it('adds the year when the session is in a different year', () => {
      expect(formatCardDay(new Date(2027, 0, 4, 9, 0), at(9, 0)).date).toMatch(/2027/);
    });
  });

  it('shows the time as a range from start and duration', () => {
    expect(formatTimeRange(at(12, 0), 50)).toMatch(/^12:00\s?(PM\s?)?–\s?12:50\s?PM$/);
  });
});
