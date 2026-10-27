// The Admin calendar's loading: each tab fetches only the dates on screen, and again when ‹ ›,
// Today or the Monthly/Weekly/Daily switch moves them. When it goes wrong the Host or paralegal
// sees an empty calendar, last month's events on this month, or an event missing near the
// edge of the month.
import { useCallback, useEffect, useRef, useState } from "react";
import type { CalendarWindow } from "./adminCalendarApi";
import { VIEWS, fetchWindow, type ViewKey } from "./views/viewCatalog";

/**
 * Rows for the dates a calendar pane shows, loaded again whenever its view or date moves the
 * range. `fetchRows` and `onError` must be stable (module-level or memoised), or every render
 * starts a new load.
 *
 * Only the newest request may set rows: quick ‹ › clicks can finish out of order, and an older
 * answer landing last would put last month's events on this month.
 */
export function useWindowedRows<T>(
  viewKey: ViewKey,
  date: Date,
  fetchRows: (window: CalendarWindow) => Promise<T[]>,
  onError: (err: unknown) => void,
) {
  const [rows, setRows] = useState<T[]>([]);
  // Only the first load blanks the pane; later ones keep the calendar on screen meanwhile.
  const [loaded, setLoaded] = useState(false);
  const latest = useRef(0);

  const { start, end } = fetchWindow(VIEWS[viewKey].period, date);
  const startMs = start.getTime();
  const endMs = end.getTime();

  const reload = useCallback(async () => {
    const request = ++latest.current;
    try {
      const next = await fetchRows({ start: new Date(startMs), end: new Date(endMs) });
      if (request === latest.current) setRows(next);
    } catch (err) {
      if (request === latest.current) {
        setRows([]);
        onError(err);
      }
    } finally {
      if (request === latest.current) setLoaded(true);
    }
  }, [startMs, endMs, fetchRows, onError]);

  useEffect(() => {
    reload();
  }, [reload]);

  return { rows, loaded, reload };
}
