import api from "./apiClient";
import { isInPhilippines } from "./philippines";
import type { LocationCheck } from "../Screening/types";

/** The caller's two-letter country, or null when they have not chosen one. */
export async function getAccountCountry(): Promise<string | null> {
  const { data } = await api.get<{ country: string | null }>("/api/account/country");
  return data.country;
}

export async function setAccountCountry(country: string): Promise<string> {
  const { data } = await api.put<{ country: string }>("/api/account/country", { country });
  return data.country;
}

/**
 * Asks the device once where it is and keeps only whether that is in the Philippines: the
 * position is dropped inside the callback and never stored or sent. Any refusal, timeout or
 * missing support is "not_checked", which the reviewing lawyer sees as such.
 */
export function checkLocation(timeoutMs = 15000): Promise<LocationCheck> {
  return new Promise((resolve) => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      resolve("not_checked");
      return;
    }
    const found = ({ coords }: GeolocationPosition) =>
      resolve(isInPhilippines(coords.latitude, coords.longitude) ? "in_philippines" : "outside_philippines");
    // Fresh first: a position kept for 10 minutes answered for the old place after moving. The kept
    // one is only a fallback when no fresh fix comes; a refusal (code 1) is not asked twice.
    navigator.geolocation.getCurrentPosition(
      found,
      (err) => {
        if (err.code === 1) {
          resolve("not_checked");
          return;
        }
        navigator.geolocation.getCurrentPosition(found, () => resolve("not_checked"), {
          enableHighAccuracy: false,
          timeout: timeoutMs,
          maximumAge: 10 * 60 * 1000,
        });
      },
      { enableHighAccuracy: false, timeout: timeoutMs, maximumAge: 0 },
    );
  });
}
