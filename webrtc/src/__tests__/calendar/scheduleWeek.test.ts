import {
  addDays,
  clockLabel,
  dayKey,
  daySummary,
  daysCovered,
  dayTitle,
  defaultSelection,
  durationLabel,
  eventKey,
  eventsForDay,
  formatHours,
  fullDayLabel,
  holidayOn,
  hourLabel,
  isAllDay,
  kindOf,
  layoutDay,
  relativeDays,
  startOfWeek,
  timeRange,
  visibleHours,
  weekTiles,
  weekTitle,
  withoutMirrors,
  type ScheduleKind,
} from "../../components/Admin/Calendar/scheduleWeek";
import type { CalendarEvent } from "../../components/Admin/Calendar/NostrCalendar";

// Local-time constructors throughout, so these hold in any TZ the suite runs in.
const at = (d: number, h: number, m = 0, month = 9) => new Date(2026, month, d, h, m);

let nextId = 1;
function ev(start: Date, end: Date, over: Partial<CalendarEvent> = {}): CalendarEvent {
  return {
    id: nextId++,
    client_id: null,
    start_time: start.toISOString(),
    end_time: end.toISOString(),
    status: "unavailable",
    reason: null,
    event_type: "unavailable",
    source: "api",
    ...over,
  };
}
const booked = (start: Date, end: Date, over: Partial<CalendarEvent> = {}) =>
  ev(start, end, { status: "booked", event_type: undefined, client_id: 7, ...over });

describe("date helpers", () => {
  it("starts the week on Sunday", () => {
    const ws = startOfWeek(at(28, 15)); // Wed 28 Oct 2026
    expect(ws.getDay()).toBe(0);
    expect(ws.getDate()).toBe(25);
    expect(ws.getHours()).toBe(0);
  });

  it("keys days in local time", () => {
    expect(dayKey(at(5, 23, 30))).toBe("2026-10-05");
    expect(dayKey(addDays(at(31, 10), 1))).toBe("2026-11-01");
  });
});

describe("labels", () => {
  it("formats clock times and drops a repeated AM/PM", () => {
    expect(clockLabel(at(28, 0))).toBe("12:00 AM");
    expect(clockLabel(at(28, 13, 30))).toBe("1:30 PM");
    expect(timeRange(at(28, 9), at(28, 10))).toBe("9:00 – 10:00 AM");
    expect(timeRange(at(28, 11), at(28, 13))).toBe("11:00 AM – 1:00 PM");
  });

  it("names hours, durations and blocked hours", () => {
    expect(hourLabel(8)).toBe("8 AM");
    expect(hourLabel(12)).toBe("12 PM");
    expect(hourLabel(19)).toBe("7 PM");
    expect(durationLabel(30)).toBe("30 min");
    expect(durationLabel(60)).toBe("1 hour");
    expect(durationLabel(90)).toBe("1.5 hours");
    expect(durationLabel(120)).toBe("2 hours");
    expect(formatHours(12.5)).toBe("12.5");
    expect(formatHours(3)).toBe("3");
    expect(formatHours(0)).toBe("0");
  });

  it("titles a week inside one month, across months and across years", () => {
    expect(weekTitle(at(25, 0))).toBe("Oct 25–31, 2026");
    expect(weekTitle(new Date(2026, 10, 29))).toBe("Nov 29 – Dec 5, 2026");
    expect(weekTitle(new Date(2026, 11, 27))).toBe("Dec 27, 2026 – Jan 2, 2027");
  });

  it("titles a day short and long", () => {
    expect(dayTitle(at(28, 9))).toBe("Wed, October 28");
    expect(fullDayLabel(at(28, 9))).toBe("Wednesday, October 28");
  });

  it("says how far away a day is", () => {
    expect(relativeDays(0)).toBe("today");
    expect(relativeDays(1)).toBe("tomorrow");
    expect(relativeDays(3)).toBe("in 3 days");
  });
});

describe("kindOf", () => {
  it("marks a booking the lawyer has not confirmed as to verify", () => {
    const b = booked(at(28, 14), at(28, 15));
    expect(kindOf(b, { attorney_confirmed: false })).toBe("toVerify");
    expect(kindOf(b, { attorney_confirmed: true })).toBe("booked");
  });

  it("treats a booking with no matching row as booked, not as a request", () => {
    expect(kindOf(booked(at(28, 9), at(28, 10)), undefined)).toBe("booked");
  });

  it("separates notes from unavailable time", () => {
    expect(kindOf(ev(at(28, 9), at(28, 10), { event_type: "note" }))).toBe("note");
    expect(kindOf(ev(at(28, 9), at(28, 10)))).toBe("unavailable");
    expect(kindOf(ev(at(28, 9), at(28, 10), { event_type: undefined }))).toBe("unavailable");
  });
});

describe("all-day and multi-day events", () => {
  it("counts 23 hours or more as all day", () => {
    expect(isAllDay(ev(at(30, 0), at(30, 23, 59)))).toBe(true);
    expect(isAllDay(ev(at(30, 8), at(30, 17)))).toBe(false);
  });

  it("lists every day a multi-day block covers", () => {
    const leave = ev(at(28, 0), at(30, 23, 59));
    expect(daysCovered(leave).map(dayKey)).toEqual(["2026-10-28", "2026-10-29", "2026-10-30"]);
  });

  it("does not count the day an event ends on at exactly midnight", () => {
    const oneDay = ev(at(28, 0), at(29, 0));
    expect(daysCovered(oneDay).map(dayKey)).toEqual(["2026-10-28"]);
  });

  it("splits a day's events into all-day and timed", () => {
    const leave = ev(at(27, 0), at(29, 23, 59));
    const hearing = ev(at(28, 13, 30), at(28, 15));
    const other = ev(at(29, 9), at(29, 10));
    const { allDay, timed } = eventsForDay([leave, hearing, other], at(28, 12));
    expect(allDay).toEqual([leave]);
    expect(timed).toEqual([hearing]);
  });

  it("finds the holiday on a day", () => {
    const hols = [{ date: "2026-10-31", localName: "All Saints' Day Eve", name: "x", countryCode: "PH" }];
    expect(holidayOn(at(31, 15), hols)?.localName).toBe("All Saints' Day Eve");
    expect(holidayOn(at(30, 15), hols)).toBeUndefined();
  });
});

describe("withoutMirrors", () => {
  it("drops the Nostr busy copy of one of our own slots and its cancelled copies", () => {
    const own = booked(at(28, 16), at(28, 17));
    const copy = ev(at(28, 16), at(28, 17), { source: "nostr", reason: "Busy" });
    const cancelled = ev(at(27, 9), at(27, 10), { source: "nostr", reason: "Cancelled" });
    const elsewhere = ev(at(29, 9), at(29, 10), { source: "nostr", reason: "Dentist" });
    expect(withoutMirrors([own], [copy, cancelled, elsewhere])).toEqual([elsewhere]);
  });
});

describe("visibleHours", () => {
  it("defaults to 8 AM – 7 PM", () => {
    expect(visibleHours([ev(at(28, 9), at(28, 10))])).toEqual({ start: 8, end: 19 });
    expect(visibleHours([])).toEqual({ start: 8, end: 19 });
  });

  it("widens to fit an early or late event instead of dropping it", () => {
    expect(visibleHours([ev(at(28, 7, 30), at(28, 8, 30)), ev(at(28, 19), at(28, 20, 15))])).toEqual({
      start: 7,
      end: 21,
    });
  });

  it("runs to midnight for an event that ends the next day", () => {
    expect(visibleHours([ev(at(28, 22), at(29, 1))]).end).toBe(24);
  });
});

describe("layoutDay", () => {
  it("places a block by its start and sizes it by its length", () => {
    const e = ev(at(28, 9), at(28, 10));
    const [b] = layoutDay([e], 8, 19, 48);
    expect(b).toMatchObject({ top: 48, height: 48, lane: 0, lanes: 1 });
    expect(b.event).toBe(e);
  });

  it("keeps a short block tall enough to tap", () => {
    const [b] = layoutDay([ev(at(28, 17, 30), at(28, 17, 40))], 8, 19, 48);
    expect(b.height).toBe(20);
  });

  it("puts overlapping events side by side", () => {
    const a = ev(at(28, 9), at(28, 11));
    const b = ev(at(28, 10), at(28, 10, 30), { event_type: "note" });
    const c = ev(at(28, 13), at(28, 14));
    const placed = layoutDay([c, b, a], 8, 19, 48);
    const by = (x: CalendarEvent) => placed.find((p) => p.event === x)!;
    expect(by(a)).toMatchObject({ lane: 0, lanes: 2 });
    expect(by(b)).toMatchObject({ lane: 1, lanes: 2 });
    expect(by(c)).toMatchObject({ lane: 0, lanes: 1 });
  });

  it("clips a block that runs past the visible hours", () => {
    const [b] = layoutDay([ev(at(28, 18), at(29, 1))], 8, 19, 48);
    expect(b.top).toBe(480);
    expect(b.height).toBe(48);
  });
});

describe("week tiles and summaries", () => {
  const kinds = new Map<string, ScheduleKind>();
  const kindFor = (e: CalendarEvent) => kinds.get(eventKey(e)) ?? kindOf(e);

  const a = booked(at(26, 10), at(26, 11));
  const b = booked(at(29, 14), at(29, 15));
  const c = ev(at(28, 13, 30), at(28, 15));
  const d = ev(at(31, 0), at(31, 23, 59)); // Sat, ends inside the week
  const e = ev(at(24, 9), at(24, 17)); // previous Saturday: outside the week
  const f = ev(at(28, 17, 30), at(28, 18), { event_type: "note" });
  kinds.set(eventKey(b), "toVerify");

  it("counts the visible week's bookings, requests and blocked hours", () => {
    const from = at(25, 0);
    const tiles = weekTiles([a, b, c, d, e, f], kindFor, from, addDays(from, 7));
    expect(tiles.booked).toBe(1);
    expect(tiles.toVerify).toBe(1);
    expect(tiles.blockedHours).toBeCloseTo(1.5 + 23 + 59 / 60, 5);
  });

  it("clips blocked time to the visible range", () => {
    const leave = ev(at(31, 0), at(33, 0)); // Sat 31 Oct → Mon 2 Nov
    const from = at(25, 0);
    expect(weekTiles([leave], kindFor, from, addDays(from, 7)).blockedHours).toBe(24);
  });

  it("summarises a day in words", () => {
    expect(daySummary([a], kindFor, null)).toBe("1 booked");
    expect(daySummary([a, b, c, f], kindFor, null)).toBe("1 booked · 1 to verify · 1 blocked · 1 note");
    expect(daySummary([], kindFor, "Araw ng mga Santo")).toBe("Holiday");
    expect(daySummary([], kindFor, null)).toBe("Nothing scheduled");
  });

  it("selects a request first, then the next thing coming up", () => {
    const from = at(25, 0);
    const to = addDays(from, 7);
    expect(defaultSelection([a, b, c], kindFor, from, to, at(28, 12))).toBe(eventKey(b));
    expect(defaultSelection([a, c, f], kindFor, from, to, at(28, 12))).toBe(eventKey(c));
    expect(defaultSelection([a], kindFor, from, to, at(28, 12))).toBeNull();
  });

  it("keys api and nostr events apart even when their ids match", () => {
    expect(eventKey(ev(at(28, 9), at(28, 10), { id: 5, source: "api" }))).not.toBe(
      eventKey(ev(at(28, 9), at(28, 10), { id: 5, source: "nostr" })),
    );
  });
});
