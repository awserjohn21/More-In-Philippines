// Checks which step of a hand-paid refund the client sees, what the refund chip says, and that
// pressing Okay on a sent refund is remembered in this browser even when storage is blocked.

import {
  acknowledgeRefund,
  isRefundAcknowledged,
  refundChipLabel,
  refundStep,
  shortHash,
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

  it('shows nothing for a cancelled, unknown or retired refund status', () => {
    expect(refundStep({ status: 'cancelled', refundDestination: null })).toBeNull();
    // Migration 139 settles every refund left on the old network-watch statuses.
    expect(refundStep({ status: 'marked_paid', refundDestination: null })).toBeNull();
    expect(refundStep({ status: 'confirming', refundDestination: null })).toBeNull();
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

describe('short ids', () => {
  it('keeps the start and end of a transaction id', () => {
    expect(shortHash('3f9a1cdeadbeef00112233445566778899aabbccddeeff00112233445566c21e')).toBe('3f9a1c…c21e');
  });

  it('leaves a short value whole', () => {
    expect(shortHash('abc')).toBe('abc');
  });
});
