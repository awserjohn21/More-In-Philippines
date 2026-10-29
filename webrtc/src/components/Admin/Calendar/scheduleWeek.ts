// The lawyer's Schedule tab, week and day views: where each consultation, request to verify,
// unavailable block and note lands on the hour grid, what the week's tiles count, and the
// words the page uses for times and dates. When a booking sits at the wrong hour, a block
// overlaps another one, a request does not show as "To verify", or the tiles count the wrong
// number of consultations or blocked hours, the cause is in here.

import type { CalendarEvent } from './NostrCalendar';
import type { PublicHoliday } from '../../Calendar/holidays';

export type ScheduleKind = 'booked' | 'toVerify' | 'unavailable' | 'note';

export const KIND_LABEL: Record<ScheduleKind, string> = {
  booked: 'Booked',
  toVerify: 'To verify',
  unavailable: 'Unavailable',
  note: 'Note',
};

export const DEFAULT_START_HOUR = 8;
export const DEFAULT_END_HOUR = 19;

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const DY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const HOUR_MS = 3_600_000;

export function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

export function addDays(d: Date, n: number): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
}

/** Sunday, matching the month grid's first column. */
export function startOfWeek(d: Date): Date {
  return addDays(startOfDay(d), -d.getDay());
}

export function sameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

export function dayKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function dayDiff(a: Date, b: Date): number {
  return Math.round((startOfDay(a).getTime() - startOfDay(b).getTime()) / (24 * HOUR_MS));
}

/** API rows and Nostr mirrors number their ids independently, so an id alone can collide. */
export function eventKey(e: CalendarEvent): string {
  return `${e.source ?? 'api'}:${e.id}`;
}

/**
 * The same rule the Dashboard uses for its requests list: a booked slot whose booking row
 * says the lawyer has not confirmed it yet. No row at all means "unknown", which reads as booked
 * rather than inventing a request.
 */
export function kindOf(e: CalendarEvent, booking?: { attorney_confirmed: boolean } | null): ScheduleKind {
  if (e.status === 'booked') return booking && booking.attorney_confirmed === false ? 'toVerify' : 'booked';
  return e.event_type === 'note' ? 'note' : 'unavailable';
}

const startOf = (e: CalendarEvent) => new Date(e.start_time);
const endOf = (e: CalendarEvent) => new Date(e.end_time);

/** The Create modal's "whole day" writes 00:00–23:59:59, which is 23h59m, not 24h. */
export function isAllDay(e: CalendarEvent): boolean {
  return endOf(e).getTime() - startOf(e).getTime() >= 23 * HOUR_MS;
}

/** Every local day the event touches; an end at exactly midnight does not reach the next day. */
export function daysCovered(e: CalendarEvent): Date[] {
  const last = startOfDay(new Date(Math.max(startOf(e).getTime(), endOf(e).getTime() - 1)));
  const days: Date[] = [];
  for (let d = startOfDay(startOf(e)); d <= last; d = addDays(d, 1)) days.push(d);
  return days;
}

export function eventsForDay(events: CalendarEvent[], day: Date): { allDay: CalendarEvent[]; timed: CalendarEvent[] } {
  const allDay: CalendarEvent[] = [];
  const timed: CalendarEvent[] = [];
  for (const e of events) {
    if (isAllDay(e)) {
      if (daysCovered(e).some((d) => sameDay(d, day))) allDay.push(e);
    } else if (sameDay(startOf(e), day)) {
      timed.push(e);
    }
  }
  return { allDay, timed };
}

/**
 * Every slot of ours is also published to Nostr as an anonymous "Busy" block (and as
 * "Cancelled" once removed), and comes back from the relays with a different id. On an hour
 * grid that copy would sit beside the real booking, so a Nostr event with the exact times of
 * one of our rows, or a cancelled copy, is left out.
 */
export function withoutMirrors(apiEvents: CalendarEvent[], nostrEvents: CalendarEvent[]): CalendarEvent[] {
  const ours = new Set(apiEvents.map((e) => `${startOf(e).getTime()}-${endOf(e).getTime()}`));
  return nostrEvents.filter(
    (e) => e.reason !== 'Cancelled' && !ours.has(`${startOf(e).getTime()}-${endOf(e).getTime()}`),
  );
}

export function holidayOn(d: Date, holidays: PublicHoliday[]): PublicHoliday | undefined {
  const key = dayKey(d);
  return holidays.find((h) => h.date === key);
}

/** Minutes after the event's own start-day midnight; an end on a later day caps at 24:00. */
function startMinute(e: CalendarEvent): number {
  const s = startOf(e);
  return s.getHours() * 60 + s.getMinutes();
}
function endMinute(e: CalendarEvent): number {
  const s = startOf(e);
  const end = endOf(e);
  if (!sameDay(s, end)) return 24 * 60;
  return end.getHours() * 60 + end.getMinutes();
}

/** 8 AM–7 PM unless something in view starts earlier or ends later; nothing is dropped. */
export function visibleHours(timed: CalendarEvent[]): { start: number; end: number } {
  let start = DEFAULT_START_HOUR;
  let end = DEFAULT_END_HOUR;
  for (const e of timed) {
    start = Math.min(start, Math.floor(startMinute(e) / 60));
    end = Math.max(end, Math.ceil(endMinute(e) / 60));
  }
  return { start, end: Math.min(end, 24) };
}

export interface PlacedBlock {
  event: CalendarEvent;
  top: number;
  height: number;
  lane: number;
  lanes: number;
}

const MIN_BLOCK_PX = 20;

/**
 * Overlapping events share their cluster's width side by side. A note can sit on top of a
 * booking (notes do not block bookings), and stacking them would hide one completely.
 */
export function layoutDay(timed: CalendarEvent[], startHour: number, endHour: number, hourPx: number): PlacedBlock[] {
  const sorted = [...timed].sort((a, b) => startMinute(a) - startMinute(b) || endMinute(b) - endMinute(a));
  const placed: PlacedBlock[] = [];
  let cluster: PlacedBlock[] = [];
  let laneEnds: number[] = [];
  let clusterEnd = -1;

  const closeCluster = () => {
    for (const p of cluster) p.lanes = laneEnds.length;
    cluster = [];
    laneEnds = [];
  };

  for (const e of sorted) {
    const s = startMinute(e);
    const en = Math.max(endMinute(e), s + 1);
    if (s >= clusterEnd) closeCluster();
    let lane = laneEnds.findIndex((end) => end <= s);
    if (lane === -1) {
      lane = laneEnds.length;
      laneEnds.push(en);
    } else {
      laneEnds[lane] = en;
    }
    clusterEnd = Math.max(s >= clusterEnd ? en : clusterEnd, en);

    const from = Math.max(s, startHour * 60);
    const to = Math.min(en, endHour * 60);
    const block: PlacedBlock = {
      event: e,
      top: ((from - startHour * 60) * hourPx) / 60,
      height: Math.max(MIN_BLOCK_PX, ((to - from) * hourPx) / 60),
      lane,
      lanes: 1,
    };
    cluster.push(block);
    placed.push(block);
  }
  closeCluster();
  return placed;
}

export interface WeekTiles {
  booked: number;
  toVerify: number;
  blockedHours: number;
}

/** Counts what starts in [from, to); blocked hours are clipped to that range. */
export function weekTiles(events: CalendarEvent[], kindFor: (e: CalendarEvent) => ScheduleKind, from: Date, to: Date): WeekTiles {
  const tiles: WeekTiles = { booked: 0, toVerify: 0, blockedHours: 0 };
  for (const e of events) {
    const kind = kindFor(e);
    const s = startOf(e);
    if (kind === 'booked' || kind === 'toVerify') {
      if (s >= from && s < to) tiles[kind] += 1;
    } else if (kind === 'unavailable') {
      const overlap = Math.min(endOf(e).getTime(), to.getTime()) - Math.max(s.getTime(), from.getTime());
      if (overlap > 0) tiles.blockedHours += overlap / HOUR_MS;
    }
  }
  return tiles;
}

export function daySummary(events: CalendarEvent[], kindFor: (e: CalendarEvent) => ScheduleKind, holiday: string | null): string {
  const n = (k: ScheduleKind) => events.filter((e) => kindFor(e) === k).length;
  const parts: string[] = [];
  if (n('booked')) parts.push(`${n('booked')} booked`);
  if (n('toVerify')) parts.push(`${n('toVerify')} to verify`);
  if (n('unavailable')) parts.push(`${n('unavailable')} blocked`);
  if (n('note')) parts.push(`${n('note')} ${n('note') === 1 ? 'note' : 'notes'}`);
  if (holiday) parts.push('holiday');
  if (!parts.length) return 'Nothing scheduled';
  const text = parts.join(' · ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** A request waiting on the lawyer first, then whatever is next, else nothing. */
export function defaultSelection(
  events: CalendarEvent[],
  kindFor: (e: CalendarEvent) => ScheduleKind,
  from: Date,
  to: Date,
  now: Date,
): string | null {
  const inView = events
    .filter((e) => startOf(e) >= from && startOf(e) < to)
    .sort((a, b) => startOf(a).getTime() - startOf(b).getTime());
  const request = inView.find((e) => kindFor(e) === 'toVerify');
  if (request) return eventKey(request);
  const next = inView.find((e) => endOf(e) > now);
  return next ? eventKey(next) : null;
}

export function clockLabel(d: Date): string {
  const h = d.getHours();
  return `${h % 12 === 0 ? 12 : h % 12}:${String(d.getMinutes()).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`;
}

export function timeRange(start: Date, end: Date): string {
  let a = clockLabel(start);
  const b = clockLabel(end);
  if (a.slice(-2) === b.slice(-2)) a = a.slice(0, -3);
  return `${a} – ${b}`;
}

export function hourLabel(h: number): string {
  const hh = h % 12 === 0 ? 12 : h % 12;
  return `${hh} ${h % 24 >= 12 ? 'PM' : 'AM'}`;
}

export function durationLabel(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  if (minutes === 60) return '1 hour';
  return `${minutes % 60 ? (minutes / 60).toFixed(1) : minutes / 60} hours`;
}

export function formatHours(h: number): string {
  const rounded = Math.round(h * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

export function weekTitle(weekStart: Date): string {
  const end = addDays(weekStart, 6);
  if (weekStart.getFullYear() !== end.getFullYear()) {
    return `${MON[weekStart.getMonth()]} ${weekStart.getDate()}, ${weekStart.getFullYear()} – ${MON[end.getMonth()]} ${end.getDate()}, ${end.getFullYear()}`;
  }
  if (weekStart.getMonth() !== end.getMonth()) {
    return `${MON[weekStart.getMonth()]} ${weekStart.getDate()} – ${MON[end.getMonth()]} ${end.getDate()}, ${end.getFullYear()}`;
  }
  return `${MON[weekStart.getMonth()]} ${weekStart.getDate()}–${end.getDate()}, ${end.getFullYear()}`;
}

export function dayTitle(d: Date): string {
  return `${DY[d.getDay()]}, ${MONTHS[d.getMonth()]} ${d.getDate()}`;
}

export function fullDayLabel(d: Date): string {
  return `${DAYS[d.getDay()]}, ${MONTHS[d.getMonth()]} ${d.getDate()}`;
}

export function shortDayLabel(d: Date): string {
  return `${DY[d.getDay()]} ${MON[d.getMonth()]} ${d.getDate()}`;
}

export function weekdayShort(d: Date): string {
  return DY[d.getDay()];
}

export function monthTitle(d: Date): string {
  return `${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

export function relativeDays(diff: number): string {
  if (diff === 0) return 'today';
  if (diff === 1) return 'tomorrow';
  return `in ${diff} days`;
}
