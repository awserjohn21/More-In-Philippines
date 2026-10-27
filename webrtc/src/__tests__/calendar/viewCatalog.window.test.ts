import { fetchWindow } from "../../components/Admin/Calendar/views/viewCatalog";

const utc = (iso: string) => new Date(iso);
const DAY_MS = 24 * 60 * 60 * 1000;

describe("fetchWindow — the dates a calendar pane asks the server for", () => {
  it("is the whole UTC day for Daily, even late in that day", () => {
    expect(fetchWindow("day", utc("2026-04-15T23:30:00Z"))).toEqual({
      start: utc("2026-04-15T00:00:00Z"),
      end: utc("2026-04-16T00:00:00Z"),
    });
  });

  it("is Monday to Monday for Weekly, matching the view's columns", () => {
    // Wednesday, and then the Sunday that closes the same week.
    for (const cursor of ["2026-04-15T10:00:00Z", "2026-04-19T22:00:00Z"]) {
      expect(fetchWindow("week", utc(cursor))).toEqual({
        start: utc("2026-04-13T00:00:00Z"),
        end: utc("2026-04-20T00:00:00Z"),
      });
    }
  });

  it("widens Monthly by the days the grid draws from the months either side", () => {
    expect(fetchWindow("month", utc("2026-04-15T12:00:00Z"))).toEqual({
      start: utc("2026-03-25T00:00:00Z"),
      end: utc("2026-05-15T00:00:00Z"),
    });
    // The last second of a month still belongs to that month.
    expect(fetchWindow("month", utc("2026-01-31T23:59:59Z"))).toEqual({
      start: utc("2025-12-25T00:00:00Z"),
      end: utc("2026-02-15T00:00:00Z"),
    });
  });

  // A day the grid draws but the window misses would look empty while holding an event, so
  // check every month against a full six-week grid starting on either Sunday or Monday.
  it.each([0, 1])("covers every cell of a six-week month grid whose weeks start on day %i", (firstDay) => {
    for (let month = 0; month < 24; month++) {
      const first = new Date(Date.UTC(2026, month, 1));
      const lead = (first.getUTCDay() - firstDay + 7) % 7;
      const gridStart = first.getTime() - lead * DAY_MS;
      const gridEnd = gridStart + 42 * DAY_MS;

      const { start, end } = fetchWindow("month", new Date(Date.UTC(2026, month, 10)));
      expect(start.getTime()).toBeLessThanOrEqual(gridStart);
      expect(end.getTime()).toBeGreaterThanOrEqual(gridEnd);
    }
  });

  // The server refuses more than 62 days in one request.
  it("never asks for more than the server allows", () => {
    for (let month = 0; month < 24; month++) {
      const { start, end } = fetchWindow("month", new Date(Date.UTC(2026, month, 10)));
      expect(end.getTime() - start.getTime()).toBeLessThanOrEqual(62 * DAY_MS);
    }
  });
});
