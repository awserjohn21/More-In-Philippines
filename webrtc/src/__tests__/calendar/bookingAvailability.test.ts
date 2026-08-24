import {
  generateDayTimeSlots,
  isSlotUnavailable,
  isDayCompletelyUnavailable,
  getAvailableSlotsForDate,
  getAvailabilityIndicator,
} from '../../components/Client/Calendar/bookingAvailability';
import type { UnavailableSlot } from '../../components/Client/Calendar/NostrCalendar';
import type { PublicHoliday } from '../../components/Calendar/holidays';

const DAY = new Date('2026-08-10T00:00:00Z'); // a Monday, no holiday

const HOLIDAY: PublicHoliday = {
  date: '2026-08-10',
  localName: 'Test Holiday',
  name: 'Test Holiday',
  countryCode: 'PH',
};

function unavailable(startHour: number, endHour: number): UnavailableSlot {
  return {
    id: 1,
    lawyer_id: 1,
    client_id: null,
    start_time: new Date(2026, 7, 10, startHour, 0).toISOString(),
    end_time: new Date(2026, 7, 10, endHour, 0).toISOString(),
    status: 'booked',
    reason: null,
  };
}

describe('bookingAvailability', () => {
  describe('generateDayTimeSlots', () => {
    it('produces exactly 6 fixed daily slots', () => {
      const slots = generateDayTimeSlots(DAY);
      expect(slots).toHaveLength(6);
      expect(slots[0].display).toBe('8 AM – 9 AM');
      expect(slots[1].display).toBe('9:30 AM – 10:30 AM');
    });
  });

  describe('isSlotUnavailable', () => {
    it('detects an overlapping unavailable slot', () => {
      const slots = generateDayTimeSlots(DAY);
      const blocked = [unavailable(8, 9)];
      expect(isSlotUnavailable(slots[0].startTime, slots[0].endTime, blocked)).toBe(true);
    });

    it('returns false when no overlap exists', () => {
      const slots = generateDayTimeSlots(DAY);
      const blocked = [unavailable(8, 9)];
      expect(isSlotUnavailable(slots[2].startTime, slots[2].endTime, blocked)).toBe(false);
    });
  });

  describe('isDayCompletelyUnavailable', () => {
    it('treats a public holiday as fully blocked', () => {
      expect(isDayCompletelyUnavailable(DAY, [], [HOLIDAY])).toBe(true);
    });

    it('is false for a normal day with no blocking slots', () => {
      expect(isDayCompletelyUnavailable(DAY, [], [])).toBe(false);
    });

    it('is true when a single unavailable slot spans the whole day', () => {
      const wholeDay: UnavailableSlot = {
        id: 2,
        lawyer_id: 1,
        client_id: null,
        start_time: new Date(2026, 7, 10, 0, 0, 0, 0).toISOString(),
        end_time: new Date(2026, 7, 10, 23, 59, 59, 999).toISOString(),
        status: 'unavailable',
        reason: null,
      };
      expect(isDayCompletelyUnavailable(DAY, [wholeDay], [])).toBe(true);
    });
  });

  describe('getAvailableSlotsForDate', () => {
    it('returns all 6 slots when nothing is blocked', () => {
      expect(getAvailableSlotsForDate(DAY, [], [])).toHaveLength(6);
    });

    it('returns an empty array on a holiday', () => {
      expect(getAvailableSlotsForDate(DAY, [], [HOLIDAY])).toHaveLength(0);
    });

    it('filters out only the overlapping slot', () => {
      const blocked = [unavailable(8, 9)];
      const available = getAvailableSlotsForDate(DAY, blocked, []);
      expect(available).toHaveLength(5);
      expect(available.find(s => s.display === '8 AM – 9 AM')).toBeUndefined();
    });
  });

  describe('getAvailabilityIndicator', () => {
    it('is "red" on a fully-blocked day', () => {
      expect(getAvailabilityIndicator(DAY, [], [HOLIDAY])).toBe('red');
    });

    it('is "green" when more than 2 slots are open', () => {
      expect(getAvailabilityIndicator(DAY, [], [])).toBe('green');
    });

    it('is "yellow" when 1-2 slots remain', () => {
      // Block 4 of 6 slots, leaving 2 open.
      const blocked = [unavailable(8, 9), unavailable(9, 11), unavailable(11, 13)];
      expect(getAvailabilityIndicator(DAY, blocked, [])).toBe('yellow');
    });
  });
});
