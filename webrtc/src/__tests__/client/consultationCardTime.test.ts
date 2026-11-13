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
    const HOUR = 3_600_000;
    const iso = (d: Date | number) => new Date(d).toISOString();
    const now = at(8, 30, 13).getTime();

    it('closes exactly 36 hours before the start, and not a minute earlier', () => {
      expect(cancelClosed(iso(now + 36 * HOUR), now)).toBe(true);
      expect(cancelClosed(iso(now + 36 * HOUR + 60_000), now)).toBe(false);
    });

    it('closes for a session tomorrow early in the morning', () => {
      expect(cancelClosed(iso(at(2, 50, 14)), now)).toBe(true);
    });

    it('stays open for a session late tomorrow night, more than 36 hours away', () => {
      expect(cancelClosed(iso(at(23, 30, 14)), now)).toBe(false);
    });

    it('stays open when the start time is missing or unparseable', () => {
      expect(cancelClosed(undefined, now)).toBe(false);
      expect(cancelClosed('not a date', now)).toBe(false);
    });

    describe('cancelDeadlineText', () => {
      it('names the day and time Cancel closes, 36 hours before the start', () => {
        expect(cancelDeadlineText(iso(at(9, 0, 17)), now)).toMatch(/^Cancel by Sun, Nov 15, 9:00\sPM\.$/);
      });

      it('says today when Cancel closes later today', () => {
        expect(cancelDeadlineText(iso(at(23, 30, 14)), now)).toMatch(/^Cancel by 11:30\sAM today\.$/);
      });

      it('gives nothing once Cancel is locked or the start is unknown', () => {
        expect(cancelDeadlineText(iso(at(2, 50, 14)), now)).toBeNull();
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
