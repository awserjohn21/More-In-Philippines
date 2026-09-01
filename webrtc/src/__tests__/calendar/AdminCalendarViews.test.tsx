import { fireEvent, render, screen } from '@testing-library/react';

import WeeklyView from '../../components/Admin/Calendar/views/WeeklyView';
import DailyView from '../../components/Admin/Calendar/views/DailyView';
import { VIEWS, isCustomView, stepDate } from '../../components/Admin/Calendar/views/viewCatalog';
import type { AppCalendarEvent } from '../../components/Calendar/calendarTypes';
import type { PublicHoliday } from '../../components/Calendar/holidays';

// Same day as WEDNESDAY below. Keyed YYYY-MM-DD in LOCAL time, which is how the calendar
// stores them — building this from toISOString would shift it a day for anyone behind UTC.
const holidays: PublicHoliday[] = [
  { date: '2026-08-19', localName: 'Araw ng mga Bayani', name: 'Heroes Day', countryCode: 'PH' },
];

// Wednesday. Its Monday-first week is Aug 17–23.
const WEDNESDAY = new Date(2026, 7, 19, 12, 0, 0);

const events: AppCalendarEvent[] = [
  {
    id: 'a',
    title: 'Relay sync fix',
    start: new Date(2026, 7, 19, 10, 0, 0).toISOString(),
    end: new Date(2026, 7, 19, 11, 0, 0).toISOString(),
    backgroundColor: '#B5872B',
  },
  {
    id: 'b',
    title: 'Out of week',
    start: new Date(2026, 8, 30, 10, 0, 0).toISOString(),
    end: new Date(2026, 8, 30, 11, 0, 0).toISOString(),
  },
  {
    id: 'c',
    title: 'Dawn maintenance',
    start: new Date(2026, 7, 19, 5, 0, 0).toISOString(),
    end: new Date(2026, 7, 19, 6, 0, 0).toISOString(),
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

    it('steps a date by the view\'s own period', () => {
      const d = new Date(2026, 7, 19);
      expect(stepDate(d, 'day', 1).getDate()).toBe(20);
      expect(stepDate(d, 'week', 1).getDate()).toBe(26);
      expect(stepDate(d, 'month', 1).getMonth()).toBe(8);
      expect(stepDate(d, 'month', -1).getMonth()).toBe(6);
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
      expect((start as Date).getHours()).toBe(9);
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
      const thursday = new Date(2026, 7, 20, 12, 0, 0);
      render(<DailyView events={events} date={thursday} holidays={holidays} />);

      expect(screen.queryByText('Araw ng mga Bayani')).not.toBeInTheDocument();
    });
  });
});