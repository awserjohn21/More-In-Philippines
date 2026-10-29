import type { Lawyer } from '../Client/Lawyers/LawyerCard';

const MAX_TILES = 8;

/** Practice areas that at least one listed lawyer offers, most lawyers first. */
export function areaCounts(lawyers: Lawyer[]): { area: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const l of lawyers) for (const a of new Set(l.specialization ?? [])) counts.set(a, (counts.get(a) ?? 0) + 1);
  return [...counts]
    .map(([area, count]) => ({ area, count }))
    .sort((x, y) => y.count - x.count || x.area.localeCompare(y.area))
    .slice(0, MAX_TILES);
}
