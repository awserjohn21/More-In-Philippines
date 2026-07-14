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
  "America/Anchorage": "US", "America/Argentina/Buenos_Aires": "AR", "America/Bogota": "CO",
  "America/Chicago": "US", "America/Denver": "US", "America/Halifax": "CA", "America/Lima": "PE",
  "America/Los_Angeles": "US", "America/Mexico_City": "MX", "America/New_York": "US",
  "America/Santiago": "CL", "America/Sao_Paulo": "BR", "America/Toronto": "CA", "America/Vancouver": "CA",
  "Asia/Bangkok": "TH", "Asia/Dhaka": "BD", "Asia/Dubai": "AE", "Asia/Hong_Kong": "HK",
  "Asia/Istanbul": "TR", "Asia/Jakarta": "ID", "Asia/Jerusalem": "IL", "Asia/Kolkata": "IN",
  "Asia/Kuala_Lumpur": "MY", "Asia/Manila": "PH", "Asia/Riyadh": "SA", "Asia/Seoul": "KR",
  "Asia/Shanghai": "CN", "Asia/Singapore": "SG", "Asia/Taipei": "TW", "Asia/Tokyo": "JP",
  "Asia/Karachi": "PK", "Asia/Ho_Chi_Minh": "VN",
  "Australia/Brisbane": "AU", "Australia/Melbourne": "AU", "Australia/Perth": "AU", "Australia/Sydney": "AU",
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
