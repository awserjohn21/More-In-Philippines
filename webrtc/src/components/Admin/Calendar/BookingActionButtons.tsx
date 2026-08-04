import { useState } from 'react';
import api from '../../Utils/apiClient';
import { extractApiError } from '../../Utils/apiClient';
import { showAlert } from '../../Utils/AlertContext';

/**
 * Confirm/Decline buttons for a single booking, shared between the compact
 * list (BookingRequests.tsx) and the "view submission" detail page.
 */
export default function BookingActionButtons({
  bookingId,
  onActed,
}: {
  bookingId: number;
  onActed: () => void | Promise<void>;
}) {
  const [acting, setActing] = useState(false);

  async function act(action: 'confirm' | 'decline') {
    setActing(true);
    try {
      await api.post(`/db_api/${action}_booking/${bookingId}`);
      showAlert(`Booking ${action}ed successfully`, 'success');
      await onActed();
    } catch (e) {
      const msg = extractApiError(e);
      showAlert(`Could not ${action} the booking: ${msg}`, 'danger');
      console.error(`${action}_booking failed:`, e);
    } finally {
      setActing(false);
    }
  }

  return (
    <div className="d-flex gap-2">
      <button
        className="btn btn-sm btn-success"
        disabled={acting}
        onClick={() => act('confirm')}
      >
        {acting ? 'Working…' : 'Confirm'}
      </button>
      <button
        className="btn btn-sm btn-outline-danger"
        disabled={acting}
        onClick={() => act('decline')}
      >
        Decline
      </button>
    </div>
  );
}
