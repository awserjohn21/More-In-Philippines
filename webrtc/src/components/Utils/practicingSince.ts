/** Same bounds the server enforces on `practicing_since`; a blank year is allowed (it is optional). */
export function practicingSinceError(value: string, currentYear: number): string | null {
  const year = value.trim();
  if (year === "") return null;
  if (/^\d{4}$/.test(year) && Number(year) >= 1900 && Number(year) <= currentYear) return null;
  return `Enter a year from 1900 to ${currentYear}, or leave it blank.`;
}
