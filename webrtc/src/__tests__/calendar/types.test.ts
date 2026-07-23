import { unavailableSlotToEvent, calendarEventToEvent } from '../../components/Calendar/types';
import type { UnavailableSlot } from '../../components/Client/Calendar/NostrCalendar';
import type { CalendarEvent } from '../../components/Admin/Calendar/NostrCalendar';

describe('unavailableSlotToEvent', () => {
  const base: UnavailableSlot = {
    id: 1,
    lawyer_id: 42,
    client_id: null,
    start_time: '2026-07-20T09:00:00.000Z',
    end_time: '2026-07-20T10:00:00.000Z',
    status: 'unavailable',
    reason: null,
  };

  it('maps a booked slot to a visible background event', () => {
    const event = unavailableSlotToEvent({ ...base, status: 'booked' });

    expect(event).toEqual({
      id: 'slot-1',
      start: base.start_time,
      end: base.end_time,
      display: 'background',
      backgroundColor: '#fff3cd',
      editable: false,
      extendedProps: {
        slotId: 1,
        lawyerId: 42,
        clientId: null,
        status: 'booked',
        reason: null,
        selectable: false,
      },
    });
  });

  it('maps an unavailable slot to a visible background event', () => {
    const event = unavailableSlotToEvent(base);

    expect(event.display).toBe('background');
    expect(event.backgroundColor).toBe('#f8d7da');
  });

  it('maps a cancelled slot to a "hidden" event, not a raw display:"none" string', () => {
    const event = unavailableSlotToEvent({ ...base, status: 'cancelled' });

    // "hidden" is the app-owned contract value; AppCalendar.tsx is responsible for
    // translating it into a real library mechanism (a CSS class), never passing the
    // literal string through as a `display` value @event-calendar/core would reject.
    expect(event.display).toBe('hidden');
  });
});

describe('calendarEventToEvent', () => {
  const base: CalendarEvent = {
    id: 7,
    client_id: null,
    start_time: '2026-07-20T09:00:00.000Z',
    end_time: '2026-07-20T10:00:00.000Z',
    status: 'unavailable',
    reason: 'Personal time off',
    source: 'api',
    event_type: 'unavailable',
  };

  it('maps a booked event with the booked title/color and non-editable', () => {
    const event = calendarEventToEvent({ ...base, status: 'booked' });

    expect(event.title).toBe('Booked');
    expect(event.backgroundColor).toBe('#fff3cd');
    expect(event.editable).toBe(false);
  });

  it('maps an api-sourced unavailable event as editable', () => {
    const event = calendarEventToEvent(base);

    expect(event.editable).toBe(true);
    expect(event.backgroundColor).toBe('#f8d7da');
    expect(event.extendedProps).toMatchObject({ eventId: 7, status: 'unavailable', source: 'api' });
  });

  it('maps a nostr-sourced unavailable event as non-editable', () => {
    const event = calendarEventToEvent({ ...base, source: 'nostr' });

    expect(event.editable).toBe(false);
  });

  it('maps a personal note with the note title/color', () => {
    const event = calendarEventToEvent({ ...base, event_type: 'note', reason: 'Lunch' });

    expect(event.title).toBe('Lunch');
    expect(event.backgroundColor).toBe('#d6e8f7');
  });
});
