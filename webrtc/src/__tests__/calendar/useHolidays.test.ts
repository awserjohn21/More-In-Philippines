import { renderHook, waitFor, act } from '@testing-library/react';
import { useHolidays } from '../../components/Calendar/useHolidays';
import type { PublicHoliday } from '../../components/Calendar/holidays';

jest.mock('../../components/Calendar/holidays', () => ({
  fetchHolidays: jest.fn(),
}));

import { fetchHolidays } from '../../components/Calendar/holidays';

const mockedFetchHolidays = fetchHolidays as jest.Mock;

const holidayFor = (year: number): PublicHoliday => ({
  date: `${year}-01-01`,
  localName: "New Year's Day",
  name: "New Year's Day",
  countryCode: 'PH',
});

describe('useHolidays', () => {
  beforeEach(() => {
    mockedFetchHolidays.mockReset();
  });

  it('fetches the current year on mount', async () => {
    const currentYear = new Date().getFullYear();
    mockedFetchHolidays.mockResolvedValueOnce([holidayFor(currentYear)]);

    const { result } = renderHook(() => useHolidays('PH'));

    await waitFor(() => {
      expect(result.current.holidays).toEqual([holidayFor(currentYear)]);
    });
    expect(mockedFetchHolidays).toHaveBeenCalledWith(currentYear, 'PH');
    expect(mockedFetchHolidays).toHaveBeenCalledTimes(1);
  });

  it('fetches a newly-visited year and merges it without dropping the current year', async () => {
    const currentYear = new Date().getFullYear();
    const nextYear = currentYear + 1;
    mockedFetchHolidays.mockImplementation((year: number) =>
      Promise.resolve([holidayFor(year)]),
    );

    const { result } = renderHook(() => useHolidays('PH'));

    await waitFor(() => {
      expect(result.current.holidays).toEqual([holidayFor(currentYear)]);
    });

    act(() => {
      result.current.onVisibleRangeChange(
        new Date(nextYear, 0, 1),
        new Date(nextYear, 0, 31),
      );
    });

    await waitFor(() => {
      expect(result.current.holidays).toEqual(
        expect.arrayContaining([holidayFor(currentYear), holidayFor(nextYear)]),
      );
    });
    expect(result.current.holidays).toHaveLength(2);
    expect(mockedFetchHolidays).toHaveBeenCalledTimes(2);
  });

  it('does not refetch a year that was already fetched', async () => {
    const currentYear = new Date().getFullYear();
    mockedFetchHolidays.mockResolvedValue([holidayFor(currentYear)]);

    const { result } = renderHook(() => useHolidays('PH'));

    await waitFor(() => {
      expect(result.current.holidays).toEqual([holidayFor(currentYear)]);
    });

    act(() => {
      result.current.onVisibleRangeChange(
        new Date(currentYear, 0, 1),
        new Date(currentYear, 0, 31),
      );
    });

    expect(mockedFetchHolidays).toHaveBeenCalledTimes(1);
  });
});
