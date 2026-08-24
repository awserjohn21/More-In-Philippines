import { format, parseISO, setHours, setMinutes, startOfDay, endOfDay, isBefore } from "date-fns";
import type { UnavailableSlot } from "./NostrCalendar";
import type { PublicHoliday } from "../../Calendar/holidays";
import { isHoliday } from "../../Calendar/holidays";

export interface TimeSlot {
  id: string;
  startTime: Date;
  endTime: Date;
  display: string;
  available: boolean;
}

/**
 * Real booking-availability logic, extracted out of Client/Calendar/calendar.tsx so
 * both the original booking page and the Dashboard's BookingModal share one source
 * of truth (real lawyer unavailability + holiday blocking + slot math) instead of
 * one of them faking it with a stub.
 */

/** Fixed 6 daily slots (8-9, 9:30-10:30, 11-12, 12:30-1:30, 2-3, 3:30-4:30). */
export function generateDayTimeSlots(date: Date): TimeSlot[] {
  const slots: TimeSlot[] = [];
  const hours = [
    { start: 8, end: 9 },
    { start: 9, startMin: 30, end: 10, endMin: 30 },
    { start: 11, end: 12 },
    { start: 12, startMin: 30, end: 13, endMin: 30 },
    { start: 14, end: 15 },
    { start: 15, startMin: 30, end: 16, endMin: 30 },
  ];

  hours.forEach((slot, index) => {
    const startTime = setMinutes(setHours(new Date(date), slot.start), slot.startMin || 0);
    const endTime = setMinutes(setHours(new Date(date), slot.end), slot.endMin || 0);

    const formatTime = (d: Date) => {
      const h = d.getHours();
      const m = d.getMinutes();
      const period = h >= 12 ? "PM" : "AM";
      const hour12 = h > 12 ? h - 12 : h === 0 ? 12 : h;
      return m > 0 ? `${hour12}:${m.toString().padStart(2, "0")} ${period}` : `${hour12} ${period}`;
    };

    slots.push({
      id: `slot-${format(date, "yyyyMMdd")}-${index}`,
      startTime,
      endTime,
      display: `${formatTime(startTime)} – ${formatTime(endTime)}`,
      available: true,
    });
  });

  return slots;
}

export function isSlotUnavailable(
  slotStart: Date,
  slotEnd: Date,
  unavailableSlots: UnavailableSlot[]
): boolean {
  return unavailableSlots.some((unavailable) => {
    const unavailableStart = parseISO(unavailable.start_time);
    const unavailableEnd = parseISO(unavailable.end_time);
    return slotStart < unavailableEnd && slotEnd > unavailableStart;
  });
}

export function isDayCompletelyUnavailable(
  date: Date,
  unavailableSlots: UnavailableSlot[],
  holidays: PublicHoliday[]
): boolean {
  // Public holidays are treated as fully unavailable, blocking booking for the whole day.
  if (isHoliday(date, holidays)) return true;

  const dayStart = startOfDay(date);
  const dayEnd = endOfDay(date);
  return unavailableSlots.some((unavailable) => {
    const unavailableStart = parseISO(unavailable.start_time);
    const unavailableEnd = parseISO(unavailable.end_time);
    return unavailableStart <= dayStart && unavailableEnd >= dayEnd;
  });
}

export function getAvailableSlotsForDate(
  date: Date,
  unavailableSlots: UnavailableSlot[],
  holidays: PublicHoliday[],
  now: Date = new Date()
): TimeSlot[] {
  if (isDayCompletelyUnavailable(date, unavailableSlots, holidays)) return [];
  const allSlots = generateDayTimeSlots(date);
  return allSlots.filter(
    (slot) =>
      !isSlotUnavailable(slot.startTime, slot.endTime, unavailableSlots) && !isBefore(slot.startTime, now)
  );
}

/**
 * Same real slots as getAvailableSlotsForDate, but taken ones are marked
 * (available: false) instead of filtered out — needed to render the
 * available/selected/taken time-slot states from the Client View brief,
 * which requires *showing* taken slots (struck through), not hiding them.
 */
export function getAllSlotsForDate(
  date: Date,
  unavailableSlots: UnavailableSlot[],
  holidays: PublicHoliday[],
  now: Date = new Date()
): TimeSlot[] {
  const allSlots = generateDayTimeSlots(date);
  if (isDayCompletelyUnavailable(date, unavailableSlots, holidays)) {
    return allSlots.map((slot) => ({ ...slot, available: false }));
  }
  return allSlots.map((slot) => ({
    ...slot,
    available:
      !isSlotUnavailable(slot.startTime, slot.endTime, unavailableSlots) && !isBefore(slot.startTime, now),
  }));
}

export function getAvailabilityIndicator(
  date: Date,
  unavailableSlots: UnavailableSlot[],
  holidays: PublicHoliday[],
  now: Date = new Date()
): "green" | "yellow" | "red" {
  if (isDayCompletelyUnavailable(date, unavailableSlots, holidays)) return "red";
  const availableSlots = getAvailableSlotsForDate(date, unavailableSlots, holidays, now);
  if (availableSlots.length === 0) return "red";
  if (availableSlots.length <= 2) return "yellow";
  return "green";
}
