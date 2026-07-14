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
 * Requests the browser's best-effort location and reduces it to a geohash immediately —
 * raw coordinates never leave the watchPosition callback, are never logged, and are never
 * stored in state or sent to the server. Mirrors the pattern used in Client/Lawyers/lawyers.tsx.
 *
 * Pass `enabled: false` to defer the permission prompt until the caller is ready for it
 * (e.g. behind a "detect my location" button) instead of firing on mount.
 */
export function useGeolocation(enabled: boolean = true): GeolocationResult {
  const [status, setStatus] = useState<GeolocationStatus>("idle");
  const [hash, setHash] = useState<string | null>(null);
  const [accuracyMeters, setAccuracyMeters] = useState<number | null>(null);
  const requestId = useRef(0);

  useEffect(() => {
    if (!enabled) return;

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
