import api, { extractApiError } from "../../Utils/apiClient";

/**
 * Accept or decline a booking request.
 *
 * Both endpoints have existed behind `require_approved_lawyer_role` for some time with **no
 * frontend caller at all**, so a lawyer could not answer a client who was waiting. The server
 * binds `lawyer_id` from the token and matches it against the row, so a lawyer can only ever
 * act on their own bookings — the slot id in the path grants nothing.
 */
export async function confirmBooking(slotId: number): Promise<void> {
  await api.post(`/db_api/confirm_booking/${slotId}`);
}

export async function declineBooking(slotId: number): Promise<void> {
  await api.post(`/db_api/decline_booking/${slotId}`);
}

/** Narrows an axios failure to something worth showing a lawyer. */
export function bookingActionError(err: unknown): string {
  return extractApiError(err);
}
