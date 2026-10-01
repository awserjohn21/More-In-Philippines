import { useEffect, useState } from "react";
import api from "./apiClient";

/**
 * The practice-area vocabulary, from `GET /db_api/practice_areas` (the `practice_areas` table).
 *
 * That table is the single source of truth: it replaced `constants/practiceAreas.ts`, a server
 * const, and a label map in `Client/Home.tsx`. Every picker and filter reads it from here.
 * Areas are plain names -- that is also what `?specialization=` and a lawyer's `practice_areas`
 * already carry, so nothing downstream had to change shape.
 */

let cached: Promise<string[]> | null = null;

/** One request per page load, shared by every caller. A failure is not cached, so the next
 *  caller retries instead of being stuck with an empty vocabulary. */
export function fetchPracticeAreas(): Promise<string[]> {
  if (!cached) {
    cached = api
      .get<unknown>("/db_api/practice_areas")
      .then((res) => {
        const data = res?.data;
        return Array.isArray(data) ? data.filter((a): a is string => typeof a === "string") : [];
      })
      .catch((err) => {
        cached = null;
        throw err;
      });
  }
  return cached;
}

/** Test seam: forget the cached vocabulary so each test starts from a cold fetch. */
export function resetPracticeAreasCache(): void {
  cached = null;
}

export function usePracticeAreas(): { areas: string[]; loading: boolean; error: boolean } {
  const [areas, setAreas] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  useEffect(() => {
    let mounted = true;
    fetchPracticeAreas()
      .then((list) => {
        if (mounted) setAreas(list);
      })
      .catch((err) => {
        console.warn("Could not load practice areas", err);
        if (mounted) setError(true);
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, []);

  return { areas, loading, error };
}
