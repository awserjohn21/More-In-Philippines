import { addDays, format, parseISO, setHours, setMinutes, startOfDay, endOfDay, isBefore } from "date-fns";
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

function formatClock(d: Date): string {
  const h = d.getHours();
  const m = d.getMinutes();
  const period = h >= 12 ? "PM" : "AM";
  const hour12 = h > 12 ? h - 12 : h === 0 ? 12 : h;
  return m > 0 ? `${hour12}:${m.toString().padStart(2, "0")} ${period}` : `${hour12} ${period}`;
}

/** "4 PM – 4:50 PM": the label a slot gives itself, reusable for a booking that is not a slot. */
export function formatSlotRange(start: Date, end: Date): string {
  return `${formatClock(start)} – ${formatClock(end)}`;
}

/**
 * Consultation length, and the gap before the next one starts. Together they set the cadence:
 * 50 + 10 = one slot per hour, always starting on the hour.
 *
 * `SLOT_MINUTES` must stay at or below the room's booked time (`session_booked_duration` in
 * `websockets/video_conference.rs`): a slot longer than it books time the room warns about and
 * then ends, and that ending erases the session's documents. Change one, change the other.
 */
export const SLOT_MINUTES = 50;
export const SLOT_GAP_MINUTES = 10;

/** The room's stated limit, counted from the booking's start; mirrors the server's booked time. */
export const SESSION_BOOKED_MINUTES = 60;
/** How long before the booked time ends everyone is warned. */
export const SESSION_WARNING_LEAD_MINUTES = 10;
/** How long the room keeps running past the booked time before it is closed for everyone. */
export const SESSION_LEEWAY_MINUTES = 20;

/**
 * Fixed 9 daily slots: 8:00–8:50, 9:00–9:50, … 16:00–16:50.
 *
 * The previous table ran 60-minute slots with 30-minute gaps — a 90-minute cadence, which is
 * why its starts alternated between the hour and the half hour (8:00, 9:30, 11:00, 12:30 …)
 * and read as irregular despite being perfectly even. At 50 + 10 the cadence is a round hour,
 * so every slot starts on it.
 *
 * Still a literal table rather than a loop: individual slots are the thing that gets adjusted
 * in practice — dropping one for a lunch break, shortening the day — and a table takes that
 * edit without anyone having to reason about a generator. `endMin` is spelled out per row for
 * the same reason.
 */
export function generateDayTimeSlots(date: Date): TimeSlot[] {
  const slots: TimeSlot[] = [];
  // Typed rather than inferred: every row below starts on the hour, so an inferred type would
  // drop `startMin` and a later half-hour slot would not compile without touching this line.
  const hours: { start: number; startMin?: number; end: number; endMin?: number }[] = [
    { start: 8, end: 8, endMin: 50 },
    { start: 9, end: 9, endMin: 50 },
    { start: 10, end: 10, endMin: 50 },
    { start: 11, end: 11, endMin: 50 },
    { start: 12, end: 12, endMin: 50 },
    { start: 13, end: 13, endMin: 50 },
    { start: 14, end: 14, endMin: 50 },
    { start: 15, end: 15, endMin: 50 },
    { start: 16, end: 16, endMin: 50 },
  ];

  hours.forEach((slot, index) => {
    const startTime = setMinutes(setHours(new Date(date), slot.start), slot.startMin || 0);
    const endTime = setMinutes(setHours(new Date(date), slot.end), slot.endMin || 0);

    slots.push({
      id: `slot-${format(date, "yyyyMMdd")}-${index}`,
      startTime,
      endTime,
      display: formatSlotRange(startTime, endTime),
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

/**
 * The booking a reschedule is moving, from a consultation's ISO start and length in minutes.
 * Undefined when the start is missing, so the dialog hides its "Moving from" strip instead of
 * showing "Invalid Date".
 */
export function currentBookingWindow(
  startIso: string | undefined,
  durationMinutes: number,
  counterpartName?: string,
): { start: Date; end: Date; counterpartName?: string } | undefined {
  if (!startIso) return undefined;
  const start = new Date(startIso);
  if (Number.isNaN(start.getTime())) return undefined;
  return { start, end: new Date(start.getTime() + durationMinutes * 60_000), counterpartName };
}

/**
 * The earliest open slot on each of the next days, for the reschedule dialog's "Soonest openings".
 *
 * Starts tomorrow, never today: a reschedule is a request the lawyer still has to accept, and a
 * slot an hour away can pass before they see it. One slot per day rather than the first five
 * overall, because five slots from the same morning would not let anyone compare days.
 */
export function getSoonestOpenings(
  unavailableSlots: UnavailableSlot[],
  holidays: PublicHoliday[],
  { count = 5, horizonDays = 92, now = new Date() }: { count?: number; horizonDays?: number; now?: Date } = {},
): TimeSlot[] {
  const firstDay = addDays(startOfDay(now), 1);
  const openings: TimeSlot[] = [];
  for (let i = 0; i < horizonDays && openings.length < count; i += 1) {
    const [earliest] = getAvailableSlotsForDate(addDays(firstDay, i), unavailableSlots, holidays, now);
    if (earliest) openings.push(earliest);
  }
  return openings;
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
