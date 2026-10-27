import { COUNTRIES } from "./countries";
import type { LocationCheck } from "../Screening/types";

/** The country as people see it everywhere: flag first, as in the MoreInLaw app. */
export function countryWithFlag(code: string | null | undefined): string {
  if (!code) return "Not set";
  const country = COUNTRIES.find((c) => c.code === code);
  return country ? `${country.flag} ${country.label}` : code;
}

/**
 * What "Use my location" may set. It only fills an empty choice: replacing a country already picked
 * let a tester in the Philippines turn Japan back into PH with one more click on Continue.
 */
export function applyLocation(current: string | null, where: LocationCheck): string | null {
  if (current) return current;
  return where === "in_philippines" ? "PH" : null;
}

/**
 * True when the server refused a Pro Bono request for the other country's form: the page shows the
 * form for the country it loaded, and the country may have changed in the app since.
 */
export function isCountryMismatch(message: string): boolean {
  return /\b(certificate_key|reason) is required\b/.test(message);
}
