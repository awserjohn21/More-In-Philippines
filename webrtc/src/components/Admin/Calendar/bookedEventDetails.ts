/**
 * What the detail modal shows when a lawyer clicks a *booked* slot.
 *
 * The calendar endpoint (`/db_api/lawyer_unavailable_slots`) returns a booked slot with no
 * `title`, `reason` or `description` — those columns belong to the lawyer's own events. The
 * modal's fallback chain therefore bottomed out at the literal word "Event", so a booked
 * consultation opened as "Event" with nothing saying who it was with. The one thing a lawyer
 * needs from that slot was the one thing missing.
 *
 * `/db_api/lawyer_bookings` has the rest (client npub, whether the attorney confirmed), keyed
 * by the same slot id, so the two are joined client-side rather than widening the calendar
 * payload.
 *
 * Pure so the wording can be asserted instead of clicked through.
 */

export interface BookedContext {
  /** Resolved Nostr display name, or null while it loads / if the profile has none. */
  clientName: string | null;
  clientNpub: string | null;
  /** Null when no matching booking row was found — "unknown", not "unconfirmed". */
  attorneyConfirmed: boolean | null;
}

export interface MetaRow {
  label: string;
  value: string;
}

/** Short enough to sit in a modal title without wrapping. */
export function shortNpub(npub: string): string {
  return npub.length <= 20 ? npub : `${npub.slice(0, 12)}…${npub.slice(-6)}`;
}

/**
 * Names the consultation by whoever it is with. Falls back through name → npub → the generic
 * label, so the title degrades gracefully while the Nostr profile is still in flight rather
 * than flashing an empty string.
 */
export function bookedEventTitle(ctx: BookedContext): string {
  if (ctx.clientName) return `Consultation with ${ctx.clientName}`;
  if (ctx.clientNpub) return `Consultation with ${shortNpub(ctx.clientNpub)}`;
  return "Client consultation";
}

/**
 * Rows under the title. "Client" is repeated here even though the title carries it, because
 * the title truncates and this row is selectable — a lawyer chasing a no-show needs the npub
 * itself, not a shortened echo of it.
 */
export function bookedEventMeta(ctx: BookedContext): MetaRow[] {
  const rows: MetaRow[] = [{ label: "Type", value: "Booked consultation" }];

  rows.push({
    label: "Client",
    value: ctx.clientName ?? ctx.clientNpub ?? "Could not be identified",
  });

  if (ctx.clientName && ctx.clientNpub) {
    rows.push({ label: "Client key", value: ctx.clientNpub });
  }

  rows.push({
    label: "Confirmed",
    value:
      ctx.attorneyConfirmed === null
        ? "Unknown"
        : ctx.attorneyConfirmed
          ? "Yes — you have confirmed this booking"
          : "Not yet — confirm it from your bookings list",
  });

  rows.push({ label: "Blocks booking", value: "Yes" });
  return rows;
}
