import { useEffect, useRef, useState } from "react";
import * as geohash from "ngeohash";

export type GeolocationStatus = "idle" | "requesting" | "granted" | "denied" | "unavailable";

export interface GeolocationResult {
  status: GeolocationStatus;
  geohash: string | null;
  accuracyMeters: number | null;
}

const MAX_ACCURACY_M = 50;
const MAX_WAIT_MS = 12000;

/**
 * Where a resolved geohash is remembered.
 *
 * `localStorage`, so it survives a reload and a new tab — `sessionStorage` is per-tab, which
 * meant the first visit in any new tab still sat through a full high-accuracy fix, which is
 * the wait this exists to remove.
 *
 * What is stored is a geohash, never coordinates: 8 characters is roughly ±19m, the same
 * precision lawyers already publish in their public Nostr profiles. The short TTL below keeps
 * it from lingering, and it is the user's own device.
 */
const GEO_CACHE_KEY = "clientGeohash";
/** Short enough that a genuine move re-resolves, long enough to span normal navigation. */
const GEO_CACHE_TTL_MS = 15 * 60 * 1000;

interface CachedFix {
  geohash: string;
  accuracyMeters: number;
  at: number;
}

function readCachedFix(): CachedFix | null {
  try {
    const raw = localStorage.getItem(GEO_CACHE_KEY);
    if (!raw) return null;
    const fix = JSON.parse(raw) as CachedFix;
    if (Date.now() - fix.at < GEO_CACHE_TTL_MS) return fix;
    // Deleted rather than left to linger — past its TTL it is location data nothing will use.
    localStorage.removeItem(GEO_CACHE_KEY);
    return null;
  } catch {
    return null;
  }
}

/**
 * Drops the cached fix. Called from `clearNamespacedAccountInfo` on logout: this is the
 * viewer's own approximate location, and on a shared browser it must not outlive their
 * session — nothing else clears it, since it is not account info.
 */
export function clearCachedFix(): void {
  try {
    localStorage.removeItem(GEO_CACHE_KEY);
  } catch {
    // Nothing to do; an unavailable store has nothing to clear.
  }
}

function writeCachedFix(geohash: string, accuracyMeters: number): void {
  try {
    localStorage.setItem(GEO_CACHE_KEY, JSON.stringify({ geohash, accuracyMeters, at: Date.now() }));
  } catch {
    // Unavailable or full — the cache is an optimisation, so fall back to re-resolving.
  }
}

/**
 * Requests the browser's best-effort location and reduces it to a geohash immediately —
 * raw coordinates never leave the watchPosition callback, are never logged, and are never
 * stored in state or sent to the server. Mirrors the pattern used in Client/Lawyers/lawyers.tsx.
 *
 * Pass `enabled: false` to defer the permission prompt until the caller is ready for it
 * (e.g. behind a "detect my location" button) instead of firing on mount.
 */
export function useGeolocation(enabled: boolean = true): GeolocationResult {
  // Seeded from the cache so returning to a page that sorts by distance applies that sort on
  // the first render, rather than showing an unsorted roster for up to MAX_WAIT_MS.
  //
  // Lazy initialisers, not a value computed in the body: the latter re-read and re-parsed
  // localStorage on every render of every component using this hook, for a value only the
  // first render can use.
  const [status, setStatus] = useState<GeolocationStatus>(() => (readCachedFix() ? "granted" : "idle"));
  const [hash, setHash] = useState<string | null>(() => readCachedFix()?.geohash ?? null);
  const [accuracyMeters, setAccuracyMeters] = useState<number | null>(
    () => readCachedFix()?.accuracyMeters ?? null,
  );
  const requestId = useRef(0);

  useEffect(() => {
    if (!enabled) return;

    // A fresh fix already in hand. Re-watching would re-prompt some browsers and spin the GPS
    // for a result we have, which is what made every return to the dashboard wait again.
    if (readCachedFix()) return;

    if (!navigator.geolocation) {
      setStatus("unavailable");
      return;
    }

    const myRequestId = ++requestId.current;
    setStatus("requesting");

    let watchId: number | null = null;
    let bestGeohash: string | null = null;
    let bestAccuracy = Infinity;
    let settled = false;

    const finish = (finalGeohash: string, finalAccuracy: number) => {
      if (settled || myRequestId !== requestId.current) return;
      settled = true;
      if (watchId !== null) navigator.geolocation.clearWatch(watchId);
      setHash(finalGeohash);
      setAccuracyMeters(Math.round(finalAccuracy));
      setStatus("granted");
      writeCachedFix(finalGeohash, Math.round(finalAccuracy));
    };

    const timeout = setTimeout(() => {
      if (!settled) {
        if (bestGeohash) finish(bestGeohash, bestAccuracy);
        else {
          settled = true;
          setStatus("unavailable");
        }
      }
    }, MAX_WAIT_MS);

    watchId = navigator.geolocation.watchPosition(
      ({ coords }) => {
        const encoded = geohash.encode(coords.latitude, coords.longitude, 8);
        if (coords.accuracy < bestAccuracy) {
          bestAccuracy = coords.accuracy;
          bestGeohash = encoded;
        }
        if (coords.accuracy <= MAX_ACCURACY_M) {
          clearTimeout(timeout);
          finish(encoded, coords.accuracy);
        }
      },
      (err) => {
        clearTimeout(timeout);
        if (!settled) {
          if (err.code === 3 /* TIMEOUT */ && bestGeohash) {
            finish(bestGeohash, bestAccuracy);
          } else {
            settled = true;
            setStatus(err.code === 1 /* PERMISSION_DENIED */ ? "denied" : "unavailable");
          }
        }
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 30000 }
    );

    return () => {
      settled = true;
      clearTimeout(timeout);
      if (watchId !== null) navigator.geolocation.clearWatch(watchId);
    };
  }, [enabled]);

  return { status, geohash: hash, accuracyMeters };
}
