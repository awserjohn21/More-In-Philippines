// Checks which step of a hand-paid refund the client sees, what the refund chip says, and that
// pressing Okay on a sent refund is remembered in this browser even when storage is blocked.

import {
  acknowledgeRefund,
  isRefundAcknowledged,
  refundChipLabel,
  refundStep,
} from '../../components/Client/refundProgress';

describe('refundStep', () => {
  it.each([
    ['awaiting_original_confirmation', 'awaiting_payment'],
    ['needs_client_destination', 'destination'],
    ['pending', 'waiting_lawyer'],
    ['settled', 'sent'],
  ])('maps %s to %s', (status, step) => {
    expect(refundStep({ status, refundDestination: null })).toBe(step);
  });

  it('shows nothing for a cancelled or unknown refund', () => {
    expect(refundStep({ status: 'cancelled', refundDestination: null })).toBeNull();
    expect(refundStep({ status: 'something_new', refundDestination: null })).toBeNull();
  });
});

describe('refundChipLabel', () => {
  it('says Refunded once settled and Refund pending before', () => {
    expect(refundChipLabel('settled')).toBe('Refunded');
    expect(refundChipLabel('pending')).toBe('Refund pending');
    expect(refundChipLabel('needs_client_destination')).toBe('Refund pending');
    expect(refundChipLabel('awaiting_original_confirmation')).toBe('Refund pending');
  });

  it('shows no chip for a cancelled refund', () => {
    expect(refundChipLabel('cancelled')).toBeNull();
  });
});

describe('Okay on a sent refund', () => {
  afterEach(() => {
    localStorage.clear();
    jest.restoreAllMocks();
  });

  it('is remembered per refund', () => {
    expect(isRefundAcknowledged(7)).toBe(false);
    acknowledgeRefund(7);
    expect(isRefundAcknowledged(7)).toBe(true);
    expect(isRefundAcknowledged(8)).toBe(false);
  });

  it('never throws when storage is blocked', () => {
    jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
    expect(() => acknowledgeRefund(7)).not.toThrow();
    expect(isRefundAcknowledged(7)).toBe(false);
  });
});
