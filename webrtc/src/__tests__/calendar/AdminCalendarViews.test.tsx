import { fireEvent, render, screen } from '@testing-library/react';

import WeeklyView from '../../components/Admin/Calendar/views/WeeklyView';
import DailyView from '../../components/Admin/Calendar/views/DailyView';
import { VIEWS, isCustomView, periodRange, stepDate } from '../../components/Admin/Calendar/views/viewCatalog';
import type { AppCalendarEvent } from '../../components/Calendar/calendarTypes';
import type { PublicHoliday } from '../../components/Calendar/holidays';

// Same day as WEDNESDAY below. Keyed YYYY-MM-DD in LOCAL time, which is how the calendar
// stores them — building this from toISOString would shift it a day for anyone behind UTC.
const holidays: PublicHoliday[] = [
  { date: '2026-08-19', localName: 'Araw ng mga Bayani', name: 'Heroes Day', countryCode: 'PH' },
];

// Wednesday 19 Aug 2026 UTC; its Monday-first week is Aug 17–23.
//
// Every fixture here is explicit UTC. These views render in UTC (AppCalendar sets
// `timeZone: "UTC"`), so local-time constructors made the suite pass or fail on the
// machine's own timezone rather than on the code.
const WEDNESDAY = new Date(Date.UTC(2026, 7, 19, 12, 0, 0));

const events: AppCalendarEvent[] = [
  {
    id: 'a',
    title: 'Relay sync fix',
    start: '2026-08-19T10:00:00Z',
    end: '2026-08-19T11:00:00Z',
    backgroundColor: '#B5872B',
  },
  {
    id: 'b',
    title: 'Out of week',
    start: '2026-09-30T10:00:00Z',
    end: '2026-09-30T11:00:00Z',
  },
  {
    id: 'c',
    title: 'Dawn maintenance',
    start: '2026-08-19T05:00:00Z',
    end: '2026-08-19T06:00:00Z',
  },
];

describe('Admin Calendar custom views', () => {
  describe('view catalog', () => {
    it('offers exactly the three views that survived — no Gantt, Timeline or Resource', () => {
      expect(Object.keys(VIEWS).sort()).toEqual(['daily', 'monthly', 'weekly']);
    });

    it('marks only the hand-built views as custom', () => {
      expect(isCustomView('weekly')).toBe(true);
      expect(isCustomView('daily')).toBe(true);
      // Monthly stays on the library, which also carries its drag-to-select.
      expect(isCustomView('monthly')).toBe(false);
    });

    it('derives the UTC span a view covers, so a count can be scoped to it', () => {
      // Without this the shell fell back to every event loaded while still labelling the
      // number "this week".
      const day = periodRange('day', WEDNESDAY);
      expect(day.start.toISOString()).toBe('2026-08-19T00:00:00.000Z');
      expect(day.end.toISOString()).toBe('2026-08-20T00:00:00.000Z');

      // Monday-first, matching the Weekly columns.
      const week = periodRange('week', WEDNESDAY);
      expect(week.start.toISOString()).toBe('2026-08-17T00:00:00.000Z');
      expect(week.end.toISOString()).toBe('2026-08-24T00:00:00.000Z');

      const month = periodRange('month', WEDNESDAY);
      expect(month.start.toISOString()).toBe('2026-08-01T00:00:00.000Z');
      expect(month.end.toISOString()).toBe('2026-09-01T00:00:00.000Z');
    });

    it('clamps a month step instead of overflowing past the target month', () => {
      // setUTCMonth(+1) on the 31st rolls into the month AFTER next: stepping forward from
      // 31 Aug produced 1 Oct, skipping September. The cursor starts at today, so any
      // 29th–31st reached this.
      const endOfAugust = new Date(Date.UTC(2026, 7, 31, 12, 0, 0));
      expect(stepDate(endOfAugust, 'month', 1).toISOString().slice(0, 10)).toBe('2026-09-30');

      const endOfJanuary = new Date(Date.UTC(2026, 0, 31, 12, 0, 0));
      expect(stepDate(endOfJanuary, 'month', 1).toISOString().slice(0, 10)).toBe('2026-02-28');
    });

    it('steps a date by the view\'s own period', () => {
      const d = new Date(Date.UTC(2026, 7, 19));
      expect(stepDate(d, 'day', 1).getUTCDate()).toBe(20);
      expect(stepDate(d, 'week', 1).getUTCDate()).toBe(26);
      expect(stepDate(d, 'month', 1).getUTCMonth()).toBe(8);
      expect(stepDate(d, 'month', -1).getUTCMonth()).toBe(6);
    });
  });

  describe('WeeklyView', () => {
    it('renders a Monday-first week and only that week\'s events', () => {
      render(<WeeklyView events={events} date={WEDNESDAY} />);

      // Mon 17 through Sun 23.
      expect(screen.getByText('17')).toBeInTheDocument();
      expect(screen.getByText('23')).toBeInTheDocument();
      expect(screen.getByText('Relay sync fix')).toBeInTheDocument();
      expect(screen.queryByText('Out of week')).not.toBeInTheDocument();
    });

    it('reports the clicked event, and the day when empty space is clicked', () => {
      const onEventClick = jest.fn();
      const onSelectSlot = jest.fn();
      render(
        <WeeklyView
          events={events}
          date={WEDNESDAY}
          onEventClick={onEventClick}
          onSelectSlot={onSelectSlot}
        />
      );

      fireEvent.click(screen.getByText('Relay sync fix'));
      expect(onEventClick).toHaveBeenCalledWith(expect.objectContaining({ eventId: 'a' }));
      // The event click must not also register as a click on the column behind it.
      expect(onSelectSlot).not.toHaveBeenCalled();
    });
  });

  describe('DailyView', () => {
    it('lays out an hour rail and places an event in its hour', () => {
      render(<DailyView events={events} date={WEDNESDAY} />);

      expect(screen.getByText('10:00 AM')).toBeInTheDocument();
      expect(screen.getByText('Relay sync fix')).toBeInTheDocument();
    });

    it('keeps an event outside the rail\'s hours visible instead of dropping it', () => {
      render(<DailyView events={events} date={WEDNESDAY} />);

      // 5am falls before the 8am–6pm rail; it belongs above it, not nowhere.
      expect(screen.getByText(/all day/i)).toBeInTheDocument();
      expect(screen.getByText('Dawn maintenance')).toBeInTheDocument();
    });

    it('proposes the clicked hour', () => {
      const onSelectSlot = jest.fn();
      render(<DailyView events={events} date={WEDNESDAY} onSelectSlot={onSelectSlot} />);

      fireEvent.click(screen.getByText('9:00 AM'));
      expect(onSelectSlot).toHaveBeenCalled();
      const [start] = onSelectSlot.mock.calls[0];
      expect((start as Date).getUTCHours()).toBe(9);
    });
  });

  describe('holidays', () => {
    it('names the holiday in the weekly column it falls on, and only that one', () => {
      render(<WeeklyView events={events} date={WEDNESDAY} holidays={holidays} />);

      expect(screen.getAllByText('Araw ng mga Bayani')).toHaveLength(1);
    });

    it('names the holiday on the daily view', () => {
      render(<DailyView events={events} date={WEDNESDAY} holidays={holidays} />);

      expect(screen.getByText('Araw ng mga Bayani')).toBeInTheDocument();
      expect(screen.getByText(/public holiday/i)).toBeInTheDocument();
    });

    it('shows nothing on a day with no holiday', () => {
      const thursday = new Date(Date.UTC(2026, 7, 20, 12, 0, 0));
      render(<DailyView events={events} date={thursday} holidays={holidays} />);

      expect(screen.queryByText('Araw ng mga Bayani')).not.toBeInTheDocument();
    });
  });
});