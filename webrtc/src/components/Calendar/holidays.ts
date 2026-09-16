import { showAlert } from "../Utils/AlertContext";
import type { AppCalendarEvent } from "./calendarTypes";

const NAGER_BASE_URL = "https://date.nager.at/api/v3";
const CACHE_PREFIX = "autodrafter.holidays.";

export interface PublicHoliday {
  date: string; // "YYYY-MM-DD"
  localName: string;
  name: string;
  countryCode: string;
}

export interface AvailableCountry {
  countryCode: string;
  name: string;
}

interface CacheEntry {
  fetchedAt: number;
  holidays: PublicHoliday[];
}

function cacheKey(year: number, countryCode: string): string {
  return `${CACHE_PREFIX}${year}:${countryCode}`;
}

function readCache(year: number, countryCode: string): PublicHoliday[] | null {
  try {
    const raw = localStorage.getItem(cacheKey(year, countryCode));
    if (!raw) return null;
    const entry: CacheEntry = JSON.parse(raw);
    return entry.holidays ?? null;
  } catch {
    return null;
  }
}

function writeCache(year: number, countryCode: string, holidays: PublicHoliday[]): void {
  try {
    const entry: CacheEntry = { fetchedAt: Date.now(), holidays };
    localStorage.setItem(cacheKey(year, countryCode), JSON.stringify(entry));
  } catch {
    // localStorage unavailable/full — non-fatal, just skip caching.
  }
}

/**
 * Fetches public holidays for a given year + ISO-3166 country code from the free,
 * keyless Nager.Date API, caching the result in localStorage (holidays for a past
 * year never change, so the cache never needs to expire). On network/API failure,
 * falls back to any cached copy so the calendar keeps working through a Nager outage;
 * only surfaces a non-blocking warning if there's no cache to fall back to.
 */
export async function fetchHolidays(year: number, countryCode: string): Promise<PublicHoliday[]> {
  const cached = readCache(year, countryCode);

  try {
    const res = await fetch(`${NAGER_BASE_URL}/PublicHolidays/${year}/${countryCode}`);
    if (!res.ok) {
      throw new Error(`Nager.Date responded with ${res.status}`);
    }
    const holidays: PublicHoliday[] = await res.json();
    writeCache(year, countryCode, holidays);
    return holidays;
  } catch (err) {
    console.error("[holidays] Failed to fetch public holidays, falling back to cache:", err);
    if (cached) {
      return cached;
    }
    showAlert(
      "Couldn't reach the public holiday service. Holiday dates won't be shown for now.",
      "warning"
    );
    return [];
  }
}

/** Fetches the list of countries Nager.Date supports, for the manual-override dropdown. */
export async function fetchAvailableCountries(): Promise<AvailableCountry[]> {
  try {
    const res = await fetch(`${NAGER_BASE_URL}/AvailableCountries`);
    if (!res.ok) {
      throw new Error(`Nager.Date responded with ${res.status}`);
    }
    return await res.json();
  } catch (err) {
    console.error("[holidays] Failed to fetch available countries:", err);
    showAlert("Couldn't load the list of countries for holiday settings.", "warning");
    return [];
  }
}

/** True if `date` (local calendar day) falls on one of the given public holidays. */
export function isHoliday(date: Date, holidays: PublicHoliday[]): boolean {
  const iso = toDateOnlyString(date);
  return holidays.some((h) => h.date === iso);
}

function toDateOnlyString(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/** Returns the ISO date string for the day after `dateStr` ("YYYY-MM-DD"). */
function nextDateString(dateStr: string): string {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

/** Maps holidays to app calendar background events (non-interactive, render-only). */
export function holidaysToBackgroundEvents(holidays: PublicHoliday[]): AppCalendarEvent[] {
  return holidays.map((h) => ({
    id: `holiday-${h.countryCode}-${h.date}`,
    start: h.date,
    // All-day single-day span: end is exclusive, so it must be the following day.
    end: nextDateString(h.date),
    allDay: true,
    display: "background",
    // Resolved from the palette by AppCalendar's wrapper, so the band follows the theme.
    backgroundColor: "var(--cal-holiday-bg)",
    title: h.localName,
    extendedProps: { isHoliday: true, holidayName: h.localName },
  }));
}
