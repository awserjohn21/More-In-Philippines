// Checks which step of a hand-paid refund the client sees, what the refund chip says, and that
// pressing Okay on a sent refund is remembered in this browser even when storage is blocked.

import {
  acknowledgeRefund,
  isRefundAcknowledged,
  notSeenTooLong,
  refundChipLabel,
  refundStep,
  shortAddress,
  shortHash,
} from '../../components/Client/refundProgress';

describe('refundStep', () => {
  it.each([
    ['awaiting_original_confirmation', 'awaiting_payment'],
    ['needs_client_destination', 'destination'],
    ['pending', 'waiting_lawyer'],
    ['marked_paid', 'on_network'],
    ['confirming', 'on_network'],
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

  it('says Refund confirming while the network is confirming it', () => {
    expect(refundChipLabel('confirming')).toBe('Refund confirming');
    expect(refundChipLabel('marked_paid')).toBe('Refund pending');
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

describe('notSeenTooLong', () => {
  const marked = '2026-11-12T10:00:00Z';

  it('is false just under 24 hours and true from 24 hours', () => {
    expect(notSeenTooLong(marked, new Date('2026-11-13T09:59:00Z'))).toBe(false);
    expect(notSeenTooLong(marked, new Date('2026-11-13T10:00:00Z'))).toBe(true);
  });

  it('is false when there is no time or it cannot be read', () => {
    expect(notSeenTooLong(null, new Date('2026-11-20T10:00:00Z'))).toBe(false);
    expect(notSeenTooLong('not a date', new Date('2026-11-20T10:00:00Z'))).toBe(false);
  });
});

describe('short ids', () => {
  it('keeps the start and end of a transaction id', () => {
    expect(shortHash('3f9a1cdeadbeef00112233445566778899aabbccddeeff00112233445566c21e')).toBe('3f9a1c…c21e');
  });

  it('keeps the start and end of an address', () => {
    expect(shortAddress('xbt1q7k2m8v4n9p3r5t7w0y2a4c6e8g0j2l4n6q8s9f2m')).toBe('xbt1q7k2…9f2m');
  });

  it('leaves a short value whole', () => {
    expect(shortHash('abc')).toBe('abc');
    expect(shortAddress('xbt1q')).toBe('xbt1q');
  });
});
