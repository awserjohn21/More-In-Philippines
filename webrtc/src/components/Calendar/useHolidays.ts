import { useCallback, useEffect, useRef, useState } from "react";
import { fetchHolidays, type PublicHoliday } from "./holidays";

/**
 * Fetches and accumulates public holidays for every year the calendar view has
 * visited, keyed by a single country code. Fetches the current year on mount,
 * then call `onVisibleRangeChange` (wire to FullCalendar's `datesSet`) whenever
 * the visible range changes so newly-navigated-to years get fetched too, instead
 * of only ever showing holidays for the year the component first mounted in.
 */
export function useHolidays(countryCode: string) {
  const [holidays, setHolidays] = useState<PublicHoliday[]>([]);
  const fetchedYears = useRef<Set<number>>(new Set());

  const ensureYear = useCallback(
    (year: number) => {
      if (fetchedYears.current.has(year)) return;
      fetchedYears.current.add(year);

      fetchHolidays(year, countryCode).then((yearHolidays) => {
        setHolidays((prev) => [...prev, ...yearHolidays]);
      });
    },
    [countryCode],
  );

  useEffect(() => {
    ensureYear(new Date().getFullYear());
  }, [ensureYear]);

  const onVisibleRangeChange = useCallback(
    (start: Date, end: Date) => {
      const startYear = start.getFullYear();
      const endYear = end.getFullYear();
      for (let year = startYear; year <= endYear; year++) {
        ensureYear(year);
      }
    },
    [ensureYear],
  );

  return { holidays, onVisibleRangeChange };
}
