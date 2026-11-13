// Tests for grouping approved pro-bono forms by their removal date. If these fail, the lawyer's
// expiry countdown would show the wrong count, the wrong date, or count a form as unsaved after
// the lawyer already downloaded it.
import { daysLeftLabel, expiryBatches } from '../../components/Screening/queueRows';
import { ScreeningSubmission } from '../../components/Screening/types';

const submission = (over: Partial<ScreeningSubmission> = {}): ScreeningSubmission => ({
  id: 1,
  client_id: 49,
  lawyer_id: 30,
  certificate_key: 'pro-bono-uploads/abc.jpg',
  status: 'pending',
  reviewer_notes: null,
  created_at: '2026-08-20T10:00:00Z',
  updated_at: null,
  ...over,
});

describe('expiryBatches', () => {
  const now = new Date('2026-11-10T08:00:00Z');

  it('groups approved, held forms by removal date, ascending', () => {
    const result = expiryBatches(
      [
        submission({ id: 1, status: 'approved', form_data: { a: 1 }, form_soft_deleted_at: '2026-11-11T00:00:00Z' }),
        submission({ id: 2, status: 'approved', form_data: { a: 1 }, form_soft_deleted_at: '2026-11-09T00:00:00Z' }),
        submission({ id: 3, status: 'approved', form_data: { a: 1 }, form_soft_deleted_at: '2026-11-09T00:00:00Z' }),
      ],
      now,
      7,
    );

    // Local midnight (the pinned test timezone, Asia/Manila, is UTC+8), not UTC midnight.
    expect(result.batches).toHaveLength(2);
    expect(result.batches[0].removalDate.toISOString()).toBe('2026-11-15T16:00:00.000Z');
    expect(result.batches[0].total).toBe(2);
    expect(result.batches[1].removalDate.toISOString()).toBe('2026-11-17T16:00:00.000Z');
    expect(result.batches[1].total).toBe(1);
    expect(result.totalForms).toBe(3);
  });

  it('groups two forms into one batch even when their exact removal instants differ', () => {
    // The real bug this guards: two forms decided minutes apart land on the same removal DAY
    // but never the same millisecond. Grouping by the exact instant (an earlier version of this
    // function did) rendered 15 one-form rows instead of 2 real batches — caught in a live
    // browser check with real e2e fixture data, never in a test, because every fixture up to
    // this one used identical timestamps for same-batch rows.
    const result = expiryBatches(
      [
        submission({ id: 1, status: 'approved', form_data: { a: 1 }, form_soft_deleted_at: '2026-11-09T02:47:14Z' }),
        submission({ id: 2, status: 'approved', form_data: { a: 1 }, form_soft_deleted_at: '2026-11-09T06:59:37Z' }),
        submission({ id: 3, status: 'approved', form_data: { a: 1 }, form_soft_deleted_at: '2026-11-09T08:13:34Z' }),
      ],
      now,
      7,
    );
    expect(result.batches).toHaveLength(1);
    expect(result.batches[0].total).toBe(3);
  });

  it('left excludes forms the lawyer already downloaded', () => {
    const result = expiryBatches(
      [
        submission({
          id: 1,
          status: 'approved',
          form_data: { a: 1 },
          form_soft_deleted_at: '2026-11-09T00:00:00Z',
          form_downloaded_at: '2026-11-10T00:00:00Z',
        }),
        submission({ id: 2, status: 'approved', form_data: { a: 1 }, form_soft_deleted_at: '2026-11-09T00:00:00Z' }),
      ],
      now,
      7,
    );

    expect(result.batches).toHaveLength(1);
    expect(result.batches[0].total).toBe(2);
    expect(result.batches[0].left).toBe(1);
    expect(result.totalLeft).toBe(1);
  });

  it('daysLeft is calendar days from now, not a millisecond count', () => {
    // now is 2026-11-10T08:00Z; removal lands 2026-11-11T00:00Z — under 16 real hours away, but
    // a full calendar day apart (tomorrow), never "0 days".
    const result = expiryBatches(
      [submission({ id: 1, status: 'approved', form_data: { a: 1 }, form_soft_deleted_at: '2026-11-04T00:00:00Z' })],
      now,
      7,
    );
    expect(result.batches[0].daysLeft).toBe(1);
  });

  it('excludes rejected submissions and rows with no form held', () => {
    const result = expiryBatches(
      [
        submission({ id: 1, status: 'rejected', form_data: { a: 1 }, form_soft_deleted_at: '2026-11-09T00:00:00Z' }),
        submission({ id: 2, status: 'approved', form_data: null, form_soft_deleted_at: '2026-11-09T00:00:00Z' }),
        submission({ id: 3, status: 'approved', form_data: { a: 1 } }),
      ],
      now,
      7,
    );
    expect(result.batches).toEqual([]);
    expect(result.totalForms).toBe(0);
    expect(result.soonest).toBeNull();
  });

  it('soonest skips a batch that is already fully saved', () => {
    const result = expiryBatches(
      [
        submission({
          id: 1,
          status: 'approved',
          form_data: { a: 1 },
          form_soft_deleted_at: '2026-11-09T00:00:00Z',
          form_downloaded_at: '2026-11-10T00:00:00Z',
        }),
        submission({ id: 2, status: 'approved', form_data: { a: 1 }, form_soft_deleted_at: '2026-11-11T00:00:00Z' }),
      ],
      now,
      7,
    );
    expect(result.soonest?.removalDate.toISOString()).toBe('2026-11-17T16:00:00.000Z');
  });

  it('is empty when nothing is waiting', () => {
    expect(expiryBatches([], now, 7)).toEqual({ batches: [], totalLeft: 0, totalForms: 0, soonest: null });
  });
});

describe('daysLeftLabel', () => {
  it('reads today, tomorrow, or a day count', () => {
    expect(daysLeftLabel(0)).toBe('today');
    expect(daysLeftLabel(-1)).toBe('today');
    expect(daysLeftLabel(1)).toBe('tomorrow');
    expect(daysLeftLabel(6)).toBe('6 days');
  });
});
