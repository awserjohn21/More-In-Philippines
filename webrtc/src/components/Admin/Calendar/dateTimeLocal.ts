/**
 * `datetime-local` input helpers. The input has no timezone of its own — the Admin Calendar
 * treats every field as UTC end-to-end (matching `AppCalendar`'s `timeZone: "UTC"`), so these
 * read/write UTC getters directly with no conversion.
 */

export function toDateTimeLocalValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}T${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}`;
}

export function fromDateTimeLocalValue(value: string): Date {
  const [datePart, timePart] = value.split("T");
  const [year, month, day] = datePart.split("-").map(Number);
  const [hour, minute] = timePart.split(":").map(Number);
  return new Date(Date.UTC(year, month - 1, day, hour, minute));
}