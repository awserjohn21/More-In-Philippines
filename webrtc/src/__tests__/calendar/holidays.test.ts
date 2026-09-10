import {
  fetchHolidays,
  isHoliday,
  holidaysToBackgroundEvents,
  type PublicHoliday,
} from '../../components/Calendar/holidays';

jest.mock('../../components/Utils/AlertContext', () => ({
  showAlert: jest.fn(),
}));

import { showAlert } from '../../components/Utils/AlertContext';

const mockedShowAlert = showAlert as jest.Mock;

const NEW_YEAR: PublicHoliday = {
  date: '2026-01-01',
  localName: "New Year's Day",
  name: "New Year's Day",
  countryCode: 'PH',
};

describe('fetchHolidays', () => {
  beforeEach(() => {
    localStorage.clear();
    global.fetch = jest.fn();
  });

  it('fetches from the API and caches the result', async () => {
    (global.fetch as jest.Mock).mockResolvedValueOnce({
      ok: true,
      json: async () => [NEW_YEAR],
    });

    const result = await fetchHolidays(2026, 'PH');

    expect(result).toEqual([NEW_YEAR]);
    expect(global.fetch).toHaveBeenCalledWith(
      'https://date.nager.at/api/v3/PublicHolidays/2026/PH',
    );
    expect(JSON.parse(localStorage.getItem('autodrafter.holidays.2026:PH')!).holidays).toEqual([
      NEW_YEAR,
    ]);
  });

  it('falls back to the cache when the fetch fails', async () => {
    localStorage.setItem(
      'autodrafter.holidays.2026:PH',
      JSON.stringify({ fetchedAt: Date.now(), holidays: [NEW_YEAR] }),
    );
    (global.fetch as jest.Mock).mockRejectedValueOnce(new Error('network down'));

    const result = await fetchHolidays(2026, 'PH');

    expect(result).toEqual([NEW_YEAR]);
    expect(mockedShowAlert).not.toHaveBeenCalled();
  });

  it('returns an empty list and warns when there is no cache to fall back to', async () => {
    (global.fetch as jest.Mock).mockRejectedValueOnce(new Error('network down'));

    const result = await fetchHolidays(2026, 'PH');

    expect(result).toEqual([]);
    expect(mockedShowAlert).toHaveBeenCalledWith(expect.stringContaining("Couldn't reach"), 'warning');
  });

  it('falls back to the cache when the API responds with a non-OK status', async () => {
    localStorage.setItem(
      'autodrafter.holidays.2026:PH',
      JSON.stringify({ fetchedAt: Date.now(), holidays: [NEW_YEAR] }),
    );
    (global.fetch as jest.Mock).mockResolvedValueOnce({ ok: false, status: 500 });

    const result = await fetchHolidays(2026, 'PH');

    expect(result).toEqual([NEW_YEAR]);
  });
});

describe('isHoliday', () => {
  it('matches a date that falls on a holiday', () => {
    expect(isHoliday(new Date(2026, 0, 1), [NEW_YEAR])).toBe(true);
  });

  it('does not match a date that is not a holiday', () => {
    expect(isHoliday(new Date(2026, 0, 2), [NEW_YEAR])).toBe(false);
  });
});

describe('holidaysToBackgroundEvents', () => {
  it('maps holidays to non-interactive app calendar background events', () => {
    const events = holidaysToBackgroundEvents([NEW_YEAR]);

    expect(events).toEqual([
      {
        id: 'holiday-PH-2026-01-01',
        start: '2026-01-01',
        end: '2026-01-02',
        allDay: true,
        display: 'background',
        backgroundColor: 'var(--cal-holiday-bg)',
        title: "New Year's Day",
        extendedProps: { isHoliday: true, holidayName: "New Year's Day" },
      },
    ]);
  });

  it('satisfies the AppCalendarEvent contract (every event has both start and end)', () => {
    const events = holidaysToBackgroundEvents([NEW_YEAR]);

    for (const event of events) {
      expect(event.id).toEqual(expect.any(String));
      expect(event.start).toBeDefined();
      expect(event.end).toBeDefined();
    }
  });
});
