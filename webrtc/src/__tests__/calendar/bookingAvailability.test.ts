import {
  generateDayTimeSlots,
  isSlotUnavailable,
  isDayCompletelyUnavailable,
  getAvailableSlotsForDate,
  getAllSlotsForDate,
  getAvailabilityIndicator,
  SLOT_MINUTES,
  SLOT_GAP_MINUTES,
} from '../../components/Client/Calendar/bookingAvailability';
import type { UnavailableSlot } from '../../components/Client/Calendar/NostrCalendar';
import type { PublicHoliday } from '../../components/Calendar/holidays';

const DAY = new Date('2026-08-10T00:00:00Z'); // a Monday, no holiday
// Fixed reference "now", before any of DAY's slots start, so slot-availability
// assertions don't depend on the real wall clock (DAY itself is a fixed calendar date).
const NOW = new Date(2026, 7, 10, 7, 0, 0, 0);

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
    it('produces one slot per hour from 08:00 to 16:00', () => {
      const slots = generateDayTimeSlots(DAY);
      expect(slots).toHaveLength(9);
      expect(slots[0].display).toBe('8 AM – 8:50 AM');
      expect(slots[1].display).toBe('9 AM – 9:50 AM');
      expect(slots[8].display).toBe('4 PM – 4:50 PM');
    });

    it('runs every slot for exactly SLOT_MINUTES', () => {
      // video_conference.rs's session cap is set to this same number. A slot longer than the
      // cap would book time the room terminates before reaching, erasing its documents with it.
      for (const slot of generateDayTimeSlots(DAY)) {
        expect((slot.endTime.getTime() - slot.startTime.getTime()) / 60000).toBe(SLOT_MINUTES);
      }
    });

    it('leaves exactly SLOT_GAP_MINUTES between one slot and the next', () => {
      const slots = generateDayTimeSlots(DAY);
      for (let i = 1; i < slots.length; i += 1) {
        expect((slots[i].startTime.getTime() - slots[i - 1].endTime.getTime()) / 60000)
          .toBe(SLOT_GAP_MINUTES);
      }
    });

    it('starts every slot on the hour', () => {
      // The distinguishing property of the new cadence: 50 + 10 divides an hour exactly,
      // where the old 60 + 30 did not and alternated onto the half hour.
      for (const slot of generateDayTimeSlots(DAY)) {
        expect(slot.startTime.getMinutes()).toBe(0);
      }
    });

    it('gives each slot a distinct id', () => {
      const ids = generateDayTimeSlots(DAY).map((s) => s.id);
      expect(new Set(ids).size).toBe(ids.length);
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
    it('returns every slot when nothing is blocked', () => {
      expect(getAvailableSlotsForDate(DAY, [], [], NOW)).toHaveLength(9);
    });

    it('returns an empty array on a holiday', () => {
      expect(getAvailableSlotsForDate(DAY, [], [HOLIDAY], NOW)).toHaveLength(0);
    });

    it('filters out only the overlapping slot', () => {
      const blocked = [unavailable(8, 9)];
      const available = getAvailableSlotsForDate(DAY, blocked, [], NOW);
      expect(available).toHaveLength(8);
      expect(available.find(s => s.display === '8 AM – 8:50 AM')).toBeUndefined();
    });

    it('does not spill a block into the next slot, thanks to the 10-minute gap', () => {
      // 08:00-08:50 is blocked; 09:00-09:50 starts after it and must survive.
      const blocked = [unavailable(8, 9)];
      const available = getAvailableSlotsForDate(DAY, blocked, [], NOW);
      expect(available.find(s => s.display === '9 AM – 9:50 AM')).toBeDefined();
    });

    it('excludes a slot whose start time has already passed', () => {
      // The 08:00 slot has already started relative to a 09:00 "now"; 09:00 itself is not
      // "before" now, so eight remain.
      const midMorning = new Date(2026, 7, 10, 9, 0, 0, 0);
      const available = getAvailableSlotsForDate(DAY, [], [], midMorning);
      expect(available).toHaveLength(8);
      expect(available.find(s => s.display === '8 AM – 8:50 AM')).toBeUndefined();
    });

    it('keeps a slot whose start time is still in the future', () => {
      const available = getAvailableSlotsForDate(DAY, [], [], NOW);
      expect(available.find(s => s.display === '8 AM – 8:50 AM')).toBeDefined();
    });
  });

  describe('getAllSlotsForDate', () => {
    it('marks an elapsed slot unavailable instead of filtering it out', () => {
      const midMorning = new Date(2026, 7, 10, 9, 0, 0, 0);
      const all = getAllSlotsForDate(DAY, [], [], midMorning);
      expect(all).toHaveLength(9);
      expect(all.find(s => s.display === '8 AM – 8:50 AM')?.available).toBe(false);
    });
  });

  describe('getAvailabilityIndicator', () => {
    it('is "red" on a fully-blocked day', () => {
      expect(getAvailabilityIndicator(DAY, [], [HOLIDAY], NOW)).toBe('red');
    });

    it('is "green" when more than 2 slots are open', () => {
      expect(getAvailabilityIndicator(DAY, [], [], NOW)).toBe('green');
    });

    it('is "yellow" when 1-2 slots remain', () => {
      // Block 7 of 9 slots (08:00 through 14:50), leaving 15:00 and 16:00 open.
      const blocked = [unavailable(8, 15)];
      expect(getAvailabilityIndicator(DAY, blocked, [], NOW)).toBe('yellow');
    });

    it('is "red" once all slots have already elapsed', () => {
      const endOfDayTime = new Date(2026, 7, 10, 23, 0, 0, 0);
      expect(getAvailabilityIndicator(DAY, [], [], endOfDayTime)).toBe('red');
    });
  });
});
