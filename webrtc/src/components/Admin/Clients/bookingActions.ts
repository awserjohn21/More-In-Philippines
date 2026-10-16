// Sends a lawyer's answer to a client's waiting booking: confirm it or decline it.
//
// This runs when a lawyer presses Confirm or Decline on a request in the Clients tab. It goes wrong
// as: Confirm or Decline doing nothing or showing an error message, or a client who stays waiting
// because the answer never reached the server (not signed in as an approved lawyer, or the booking
// is not theirs).

import api, { extractApiError } from "../../Utils/apiClient";

/**
 * Accept or decline a booking request.
 *
 * Both endpoints have existed behind `require_approved_lawyer_role` for some time with **no
 * frontend caller at all**, so a lawyer could not answer a client who was waiting. The server
 * binds `lawyer_id` from the token and matches it against the row, so a lawyer can only ever
 * act on their own bookings — the slot id in the path grants nothing.
 */
// Confirms the booking so the client sees it as accepted. Fails if the booking belongs to
// another lawyer or the account is not an approved lawyer.
export async function confirmBooking(slotId: number): Promise<void> {
  await api.post(`/db_api/confirm_booking/${slotId}`);
}

// Declines the booking, which marks it cancelled. Fails for the same reasons as confirming.
export async function declineBooking(slotId: number): Promise<void> {
  await api.post(`/db_api/decline_booking/${slotId}`);
}

/** Narrows an axios failure to something worth showing a lawyer. */
export function bookingActionError(err: unknown): string {
  return extractApiError(err);
}
