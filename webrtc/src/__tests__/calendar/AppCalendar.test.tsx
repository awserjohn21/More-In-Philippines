import { render, waitFor, cleanup } from '@testing-library/react';
import type { AppCalendarEvent } from '../../components/Calendar/calendarTypes';

// @event-calendar/core is Svelte-based ESM with no CJS build, and its transitive
// dependency chain (svelte -> esm-env -> ...) isn't transformable under Jest's CJS
// runtime without much more invasive config changes. Mock the library boundary
// instead, and assert AppCalendar.tsx's own translation logic — the options object
// it builds, and how it turns @event-calendar/core callbacks into app callbacks.
// This is exactly what the audit's real bugs (dayCellContent, display:"hidden",
// selectAllow vs selectConstraint) lived in.
interface FakeCalendarOptions {
  dayCellContent: (arg: { date: Date; allDay: boolean; isToday: boolean; resource: unknown }) => { html?: string };
  selectAllow?: unknown;
  selectConstraint?: (arg: { start: Date; end: Date }) => boolean;
  editable: boolean;
  eventStartEditable: boolean;
  eventDurationEditable: boolean;
  eventContent: (info: { event: { title?: unknown; extendedProps?: Record<string, unknown> } }) => { html?: string };
  eventClick: (info: {
    event: {
      id: string | number;
      title?: unknown;
      start: Date;
      end: Date;
      allDay?: boolean;
      extendedProps: Record<string, unknown>;
    };
  }) => void;
  eventDrop: (info: {
    event: { id: string | number; start: Date; end: Date; extendedProps: Record<string, unknown> };
    revert: () => void;
  }) => void;
}

const fakeCalendarInstance = { setOption: jest.fn() };
const createCalendarMock = jest.fn((...args: unknown[]) => {
  void args;
  return fakeCalendarInstance;
});
const destroyCalendarMock = jest.fn((...args: unknown[]) => {
  void args;
  return Promise.resolve();
});

jest.mock('@event-calendar/core', () => ({
  createCalendar: (...args: unknown[]) => createCalendarMock(...args),
  destroyCalendar: (...args: unknown[]) => destroyCalendarMock(...args),
  DayGrid: {},
  TimeGrid: {},
  List: {},
  Interaction: {},
  ResourceTimeline: {},
  ResourceTimeGrid: {},
}));

import AppCalendar from '../../components/Calendar/AppCalendar';

afterEach(() => {
  cleanup();
  jest.clearAllMocks();
});

function getOptions(): FakeCalendarOptions {
  return createCalendarMock.mock.calls[0][2] as FakeCalendarOptions;
}

describe('AppCalendar', () => {
  it('always includes the day-of-month number in dayCellContent output (regression test for the blank-cell bug)', async () => {
    render(<AppCalendar mode="view" events={[]} initialView="dayGridMonth" />);
    await waitFor(() => expect(createCalendarMock).toHaveBeenCalled());

    const options = getOptions();
    const someDate = new Date(2026, 6, 15); // July 15, 2026 (no availability callback provided)
    const content = options.dayCellContent({ date: someDate, allDay: true, isToday: false, resource: undefined });

    expect(content).not.toEqual({});
    expect(content.html).toContain('15');
  });

  it('passes hiddenDays through only when a caller asks for a shorter week', async () => {
    render(<AppCalendar mode="view" events={[]} hiddenDays={[0, 6]} />);
    await waitFor(() => expect(createCalendarMock).toHaveBeenCalled());
    expect(getOptions()).toMatchObject({ hiddenDays: [0, 6] });

    cleanup();
    createCalendarMock.mockClear();
    render(<AppCalendar mode="view" events={[]} />);
    await waitFor(() => expect(createCalendarMock).toHaveBeenCalled());
    expect(getOptions()).not.toHaveProperty('hiddenDays');
  });

  it('passes scrollTime and allDaySlot through only when a caller asks for them', async () => {
    render(<AppCalendar mode="view" events={[]} scrollTime="08:00" allDaySlot={false} />);
    await waitFor(() => expect(createCalendarMock).toHaveBeenCalled());
    expect(getOptions()).toMatchObject({ scrollTime: '08:00', allDaySlot: false });

    cleanup();
    createCalendarMock.mockClear();
    render(<AppCalendar mode="view" events={[]} />);
    await waitFor(() => expect(createCalendarMock).toHaveBeenCalled());
    expect(getOptions()).not.toHaveProperty('scrollTime');
    expect(getOptions()).not.toHaveProperty('allDaySlot');
  });

  it('leaves the date number out of each week column when dayNumbers is off, since the header already names the day', async () => {
    render(<AppCalendar mode="view" events={[]} initialView="timeGridWeek" dayNumbers={false} />);
    await waitFor(() => expect(createCalendarMock).toHaveBeenCalled());
    const content = getOptions().dayCellContent({ date: new Date(2026, 6, 15), allDay: false, isToday: false, resource: undefined });
    expect(content.html).not.toContain('15');
  });

  it('renders the availability dot alongside the day number, not instead of it', async () => {
    render(
      <AppCalendar
        mode="view"
        events={[]}
        initialView="dayGridMonth"
        getDayAvailability={(date) => (date.getDate() === 15 ? 'green' : null)}
      />
    );
    await waitFor(() => expect(createCalendarMock).toHaveBeenCalled());

    const options = getOptions();
    const flagged = options.dayCellContent({ date: new Date(2026, 6, 15), allDay: true, isToday: false, resource: undefined });
    const unflagged = options.dayCellContent({ date: new Date(2026, 6, 16), allDay: true, isToday: false, resource: undefined });

    expect(flagged.html).toContain('15');
    // The dot's colour is a theme-driven CSS custom property now, not a hardcoded
    // hex (Stage 4a) — the wrapper sets --cal-dot-* from the palette so the dots
    // follow light/dark without rebuilding the mount-once calendar instance.
    expect(flagged.html).toContain('var(--cal-dot-green)');
    expect(unflagged.html).toContain('16');
    expect(unflagged.html).not.toContain('var(--cal-dot-green)');
    // Still the real point of this test: the day number survives, since
    // dayCellContent REPLACES the whole cell rather than decorating it.
    expect(unflagged.html).not.toContain('border-radius: 50%');
  });

  it('translates a "hidden" display event into a classNames-based hide instead of passing an invalid display value', async () => {
    const hiddenEvent: AppCalendarEvent = {
      id: 'slot-1',
      start: '2026-07-20T09:00:00.000Z',
      end: '2026-07-20T10:00:00.000Z',
      title: 'Cancelled slot',
      display: 'hidden',
    };

    render(<AppCalendar mode="view" events={[hiddenEvent]} initialView="timeGridWeek" />);

    await waitFor(() => {
      const setOptionCalls = fakeCalendarInstance.setOption.mock.calls;
      expect(setOptionCalls.some(([name]: [string]) => name === 'events')).toBe(true);
    });

    interface LibraryEvent {
      id: string | number;
      display?: string;
      classNames?: string[];
    }

    const eventsCall = fakeCalendarInstance.setOption.mock.calls.find(([name]: [string]) => name === 'events');
    const [, libraryEvents] = eventsCall as [string, LibraryEvent[]];
    const mapped = libraryEvents.find((e) => e.id === 'slot-1')!;

    // "hidden" must never be forwarded as-is (the library only accepts "auto"|"background").
    expect(mapped.display).not.toBe('hidden');
    expect(mapped.classNames).toContain('ec-app-hidden');
  });

  it(
    'seeds resources and events into the initial createCalendar() options, not only via a ' +
      'later setOption — a one-shot resources array (fetched once, never updated again, as in ' +
      'a resource-timeline view) would otherwise depend on a setOption call that can race ahead ' +
      'of calendarRef.current being assigned and silently no-op, permanently leaving the ' +
      'calendar with an empty resource list',
    async () => {
      const resources = [{ id: '1', title: 'npub1parale...' }];
      const event: AppCalendarEvent = {
        id: 'evt-1',
        start: '2026-07-20T09:00:00.000Z',
        end: '2026-07-20T10:00:00.000Z',
        title: 'Task',
        resourceId: '1',
      };
      render(
        <AppCalendar mode="manage" events={[event]} initialView="resourceTimelineWeek" resources={resources} />
      );
      await waitFor(() => expect(createCalendarMock).toHaveBeenCalled());

      const options = getOptions() as unknown as {
        resources: { id: string; title: string }[];
        events: { id: string | number }[];
      };
      expect(options.resources).toEqual(resources);
      expect(options.events.some((e) => e.id === 'evt-1')).toBe(true);
    }
  );

  // Regression tests for the six-row month overflow: a dayGridMonth's rows are `auto`, so a
  // month spilling into a sixth week rendered taller than its caller's fixed-height panel and
  // pushed out of it. The fix is the library's own fitting mode — a definite `height` on `.ec`
  // plus `dayMaxEvents` (which is what puts the grid in `ec-uniform`, equal-fraction rows).
  describe('fixed-height fitting', () => {
    it('forwards height and dayMaxEvents into the initial options so a six-row month fits its panel', async () => {
      render(<AppCalendar mode="view" events={[]} initialView="dayGridMonth" height="100%" dayMaxEvents />);
      await waitFor(() => expect(createCalendarMock).toHaveBeenCalled());

      const options = getOptions() as unknown as { height?: string; dayMaxEvents?: boolean };
      expect(options.height).toBe('100%');
      expect(options.dayMaxEvents).toBe(true);
    });

    it('fills the wrapper and the library container so a percentage height has a definite ancestor', async () => {
      // A `%` height resolves against the nearest ancestor with a definite height; against an
      // `auto` one it is indefinite and the calendar silently falls back to content-sized —
      // i.e. the bug would still be there while the option looked correctly set.
      const { container } = render(
        <AppCalendar mode="view" events={[]} initialView="dayGridMonth" height="100%" dayMaxEvents />
      );
      await waitFor(() => expect(createCalendarMock).toHaveBeenCalled());

      const wrapper = container.firstElementChild as HTMLElement;
      expect(wrapper.style.height).toBe('100%');
      expect((wrapper.firstElementChild as HTMLElement).style.height).toBe('100%');
    });

    it('stays content-sized when no height is given, so existing callers are untouched', async () => {
      const { container } = render(<AppCalendar mode="view" events={[]} initialView="dayGridMonth" />);
      await waitFor(() => expect(createCalendarMock).toHaveBeenCalled());

      const options = getOptions() as unknown as { height?: string; dayMaxEvents?: boolean };
      expect(options.height).toBeUndefined();
      expect(options.dayMaxEvents).toBe(false);

      const wrapper = container.firstElementChild as HTMLElement;
      expect(wrapper.style.height).toBe('');
      expect((wrapper.firstElementChild as HTMLElement).style.height).toBe('auto');
    });
  });

  it('uses selectConstraint (a real @event-calendar/core option), not the nonexistent selectAllow', async () => {
    render(<AppCalendar mode="book" events={[]} initialView="dayGridMonth" />);
    await waitFor(() => expect(createCalendarMock).toHaveBeenCalled());

    const options = getOptions();
    expect(options.selectAllow).toBeUndefined();
    expect(typeof options.selectConstraint).toBe('function');
  });

  it('translates eventClick into onEventClick with the title and time range a detail modal needs', async () => {
    const onEventClick = jest.fn();
    render(<AppCalendar mode="manage" events={[]} initialView="timeGridWeek" onEventClick={onEventClick} />);
    await waitFor(() => expect(createCalendarMock).toHaveBeenCalled());

    const options = getOptions();
    const start = new Date('2026-07-20T09:00:00.000Z');
    const end = new Date('2026-07-20T10:00:00.000Z');
    options.eventClick({
      event: { id: 42, title: 'Court hearing', start, end, allDay: false, extendedProps: { status: 'unavailable' } },
    });

    expect(onEventClick).toHaveBeenCalledWith({
      eventId: '42',
      title: 'Court hearing',
      start,
      end,
      allDay: false,
      extendedProps: { status: 'unavailable' },
    });
  });

  // Regression test for the phantom-drag bug: eventStartEditable/eventDurationEditable default
  // to TRUE in @event-calendar/core and are resolved BEFORE `editable`, so leaving them unset
  // made every event draggable even in read-only modes — where the drop was silently discarded.
  it.each([
    ['view', false],
    ['book', false],
    ['manage', true],
  ] as const)('sets all three editable flags together for mode="%s"', async (mode, expected) => {
    render(<AppCalendar mode={mode} events={[]} initialView="dayGridMonth" />);
    await waitFor(() => expect(createCalendarMock).toHaveBeenCalled());

    const options = getOptions();
    expect(options.editable).toBe(expected);
    expect(options.eventStartEditable).toBe(expected);
    expect(options.eventDurationEditable).toBe(expected);
  });

  it('escapes user-entered titles in eventContent instead of interpolating raw HTML', async () => {
    render(<AppCalendar mode="view" events={[]} initialView="dayGridMonth" />);
    await waitFor(() => expect(createCalendarMock).toHaveBeenCalled());

    const options = getOptions();
    const content = options.eventContent({
      event: { title: '<img src=x onerror="alert(1)">', extendedProps: {} },
    });

    expect(content.html).not.toContain('<img');
    expect(content.html).toContain('&lt;img');
  });

  it('calls the latest onEventClick after a re-render, not the one frozen at mount', async () => {
    const first = jest.fn();
    const second = jest.fn();
    const { rerender } = render(
      <AppCalendar mode="manage" events={[]} initialView="timeGridWeek" onEventClick={first} />
    );
    await waitFor(() => expect(createCalendarMock).toHaveBeenCalled());

    rerender(<AppCalendar mode="manage" events={[]} initialView="timeGridWeek" onEventClick={second} />);

    const start = new Date('2026-07-20T09:00:00.000Z');
    getOptions().eventClick({ event: { id: 1, title: 't', start, end: start, extendedProps: {} } });

    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });

  it('translates eventDrop into onEventDrop with a callable revert', async () => {
    const onEventDrop = jest.fn();
    const revert = jest.fn();
    render(<AppCalendar mode="manage" events={[]} initialView="timeGridWeek" onEventDrop={onEventDrop} />);
    await waitFor(() => expect(createCalendarMock).toHaveBeenCalled());

    const options = getOptions();
    const start = new Date('2026-07-20T09:00:00.000Z');
    const end = new Date('2026-07-20T10:00:00.000Z');
    options.eventDrop({ event: { id: 7, start, end, extendedProps: {} }, revert });

    expect(onEventDrop).toHaveBeenCalledWith({ eventId: '7', start, end, extendedProps: {}, revert });
  });

  it('offers every resource view by default when resources are passed', async () => {
    render(
      <AppCalendar mode="view" events={[]} initialView="resourceTimelineWeek" resources={[{ id: '1', title: 'A' }]} />
    );
    await waitFor(() => expect(createCalendarMock).toHaveBeenCalled());

    const options = getOptions() as unknown as { headerToolbar: { end: string } };
    expect(options.headerToolbar.end).toContain('resourceTimelineWeek');
    expect(options.headerToolbar.end).toContain('dayGridMonth');
  });

  it('falls back to the plain day/week/list set when resources are omitted', async () => {
    render(<AppCalendar mode="view" events={[]} initialView="dayGridMonth" />);
    await waitFor(() => expect(createCalendarMock).toHaveBeenCalled());

    const options = getOptions() as unknown as { headerToolbar: { end: string } };
    expect(options.headerToolbar.end).not.toContain('resourceTimeline');
    expect(options.headerToolbar.end).toContain('dayGridMonth');
  });

  it('restricts the offered views to availableViews when provided, even with resources present', async () => {
    render(
      <AppCalendar
        mode="manage"
        events={[]}
        initialView="resourceTimelineWeek"
        resources={[{ id: '1', title: 'A' }]}
        availableViews={['dayGridMonth', 'timeGridWeek']}
      />
    );
    await waitFor(() => expect(createCalendarMock).toHaveBeenCalled());

    const options = getOptions() as unknown as { headerToolbar: { end: string } };
    expect(options.headerToolbar.end).toBe('dayGridMonth,timeGridWeek');
    expect(options.headerToolbar.end).not.toContain('resourceTimeline');
  });

  it('updates the offered view set via setOption when availableViews changes, without remounting', async () => {
    const { rerender } = render(
      <AppCalendar mode="manage" events={[]} initialView="dayGridMonth" availableViews={['dayGridMonth']} />
    );
    await waitFor(() => expect(createCalendarMock).toHaveBeenCalled());
    expect(createCalendarMock).toHaveBeenCalledTimes(1);

    rerender(
      <AppCalendar
        mode="manage"
        events={[]}
        initialView="dayGridMonth"
        availableViews={['dayGridMonth', 'timeGridWeek', 'timeGridDay']}
      />
    );

    await waitFor(() => {
      const call = fakeCalendarInstance.setOption.mock.calls.find(([name]: [string]) => name === 'headerToolbar');
      expect(call).toBeDefined();
    });
    const [, headerToolbar] = fakeCalendarInstance.setOption.mock.calls
      .filter(([name]: [string]) => name === 'headerToolbar')
      .pop() as [string, { end: string }];
    expect(headerToolbar.end).toBe('dayGridMonth,timeGridWeek,timeGridDay');
    // No second mount — the calendar instance is reused, only its option is patched.
    expect(createCalendarMock).toHaveBeenCalledTimes(1);
  });

  it('destroys the calendar instance exactly once on unmount', async () => {
    const { unmount } = render(<AppCalendar mode="view" events={[]} initialView="dayGridMonth" />);
    await waitFor(() => expect(createCalendarMock).toHaveBeenCalled());

    unmount();

    await waitFor(() => expect(destroyCalendarMock).toHaveBeenCalledTimes(1));
  });
});
