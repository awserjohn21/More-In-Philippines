import { APRIL_TIPS, LANDING_TIPS } from './landingTips';

export type SeasonalProp = { kind: 'parol' } | { kind: 'sign'; text: string };

export const PAROL_TIP = 'Maligayang Pasko! Even paperwork deserves a holiday.';
export const NEW_YEAR_TIP = 'New year, new docket.';

// Months are 0-based, as in Date.
const isParolSeason = (d: Date) => d.getMonth() === 11 && d.getDate() >= 16 && d.getDate() <= 24;
const isNewYear = (d: Date) => d.getMonth() === 0 && d.getDate() === 1;
const isAprilFools = (d: Date) => d.getMonth() === 3 && d.getDate() === 1;

/** A one-off first tip for a seasonal day (visitor's local date), else null. */
export function seasonalTip(date: Date): string | null {
  if (isParolSeason(date)) return PAROL_TIP;
  if (isNewYear(date)) return NEW_YEAR_TIP;
  return null;
}

/** What the mascot holds in place of the magnifier on a seasonal day, else null. */
export function seasonalProp(date: Date): SeasonalProp | null {
  if (isParolSeason(date)) return { kind: 'parol' };
  if (isNewYear(date)) return { kind: 'sign', text: String(date.getFullYear()) };
  return null;
}

/** The tip rotation for the day: legalese on 1 April, the usual tips otherwise. */
export function tipsFor(date: Date): readonly string[] {
  return isAprilFools(date) ? APRIL_TIPS : LANDING_TIPS;
}
