/**
 * Offline IANA timezone → ISO-3166-1 alpha-2 country code mapping, covering the
 * zones users are actually assigned by browsers (one representative zone per
 * country/region group). Deliberately not exhaustive of every historical alias —
 * falls back to the `AvailableCountries` dropdown (see holidays.ts) when unmapped.
 *
 * Note: this module only answers "what country is this browser probably in?" for
 * the holiday lookup. It does not perform UTC↔local time conversion — that's handled
 * natively by `Date`/`toISOString()` plus FullCalendar's `timeZone: 'local'` once the
 * serialization boundary sends proper UTC ISO strings (see the UTC refactor).
 */
const TIMEZONE_TO_COUNTRY: Record<string, string> = {
  "Africa/Abidjan": "CI", "Africa/Accra": "GH", "Africa/Addis_Ababa": "ET", "Africa/Algiers": "DZ",
  "Africa/Cairo": "EG", "Africa/Casablanca": "MA", "Africa/Johannesburg": "ZA", "Africa/Lagos": "NG",
  "Africa/Nairobi": "KE", "Africa/Tunis": "TN",
  "Africa/Kinshasa": "CD", "Africa/Dakar": "SN", "Africa/Khartoum": "SD", "Africa/Kampala": "UG",
  "Africa/Dar_es_Salaam": "TZ", "Africa/Maputo": "MZ", "Africa/Windhoek": "NA",
  "America/Anchorage": "US", "America/Argentina/Buenos_Aires": "AR", "America/Bogota": "CO",
  "America/Chicago": "US", "America/Denver": "US", "America/Phoenix": "US", "America/Detroit": "US",
  "America/Halifax": "CA", "America/Lima": "PE",
  "America/Los_Angeles": "US", "America/Mexico_City": "MX", "America/New_York": "US",
  "America/Santiago": "CL", "America/Sao_Paulo": "BR", "America/Toronto": "CA", "America/Vancouver": "CA",
  "America/Edmonton": "CA", "America/Winnipeg": "CA", "America/Regina": "CA", "America/St_Johns": "CA",
  "America/Caracas": "VE", "America/Montevideo": "UY", "America/La_Paz": "BO", "America/Asuncion": "PY",
  "America/Guayaquil": "EC", "America/Panama": "PA", "America/Guatemala": "GT", "America/Havana": "CU",
  "America/Santo_Domingo": "DO", "America/Port-au-Prince": "HT",
  "Asia/Bangkok": "TH", "Asia/Dhaka": "BD", "Asia/Dubai": "AE", "Asia/Hong_Kong": "HK",
  "Asia/Istanbul": "TR", "Asia/Jakarta": "ID", "Asia/Jerusalem": "IL", "Asia/Kolkata": "IN",
  "Asia/Kuala_Lumpur": "MY", "Asia/Manila": "PH", "Asia/Riyadh": "SA", "Asia/Seoul": "KR",
  "Asia/Shanghai": "CN", "Asia/Singapore": "SG", "Asia/Taipei": "TW", "Asia/Tokyo": "JP",
  "Asia/Karachi": "PK", "Asia/Ho_Chi_Minh": "VN",
  "Asia/Baghdad": "IQ", "Asia/Tehran": "IR", "Asia/Beirut": "LB", "Asia/Amman": "JO",
  "Asia/Kuwait": "KW", "Asia/Qatar": "QA", "Asia/Bahrain": "BH",
  "Asia/Colombo": "LK", "Asia/Kathmandu": "NP", "Asia/Yangon": "MM", "Asia/Phnom_Penh": "KH",
  "Asia/Vientiane": "LA",
  "Australia/Brisbane": "AU", "Australia/Melbourne": "AU", "Australia/Perth": "AU", "Australia/Sydney": "AU",
  "Australia/Adelaide": "AU", "Australia/Darwin": "AU", "Australia/Hobart": "AU",
  "Europe/Amsterdam": "NL", "Europe/Athens": "GR", "Europe/Berlin": "DE", "Europe/Brussels": "BE",
  "Europe/Bucharest": "RO", "Europe/Budapest": "HU", "Europe/Copenhagen": "DK", "Europe/Dublin": "IE",
  "Europe/Helsinki": "FI", "Europe/Lisbon": "PT", "Europe/London": "GB", "Europe/Madrid": "ES",
  "Europe/Moscow": "RU", "Europe/Oslo": "NO", "Europe/Paris": "FR", "Europe/Prague": "CZ",
  "Europe/Rome": "IT", "Europe/Stockholm": "SE", "Europe/Vienna": "AT", "Europe/Warsaw": "PL",
  "Europe/Zurich": "CH",
  "Pacific/Auckland": "NZ", "Pacific/Honolulu": "US",
};

/** Returns the viewer's IANA timezone, e.g. "Asia/Manila". Always defined per spec. */
export function getUserTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/** Best-effort, fully offline timezone → ISO-3166 country code guess. Null if unmapped (let the user pick). */
export function timeZoneToCountry(timeZone: string): string | null {
  return TIMEZONE_TO_COUNTRY[timeZone] ?? null;
}

/** Convenience: detected country for the current viewer, or null if unmapped. */
export function detectUserCountry(): string | null {
  return timeZoneToCountry(getUserTimeZone());
}

/** @event-calendar/core returns fake-local Dates where local field values equal the
 *  intended UTC times. Calling getUTC* / toISOString() on them re-applies the browser's
 *  real offset. This converts them to genuine UTC Dates so the rest of the code can
 *  safely use UTC methods. */
export function toRealUtcDate(fakeLocalDate: Date): Date {
  return new Date(Date.UTC(
    fakeLocalDate.getFullYear(),
    fakeLocalDate.getMonth(),
    fakeLocalDate.getDate(),
    fakeLocalDate.getHours(),
    fakeLocalDate.getMinutes(),
    fakeLocalDate.getSeconds(),
    fakeLocalDate.getMilliseconds()
  ));
}
