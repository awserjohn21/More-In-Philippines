import {
  buildQueue,
  legacyRow,
  normaliseStatus,
  savableFiles,
  formRemovalDate,
  formsAwaitingDownload,
  submissionRow,
  abroadWording,
  approveConfirmMessage,
  LegacyApproval,
} from '../../components/Screening/queueRows';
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

const approval = (over: Partial<LegacyApproval> = {}): LegacyApproval => ({
  id: 1,
  lawyer_id: 30,
  document1: 'pro-bono-uploads/decl.pdf',
  document2: 'pro-bono-uploads/indigency.pdf',
  status: 'pending',
  created_at: '2026-08-19T10:00:00Z',
  updated_at: null,
  ...over,
});

describe('normaliseStatus', () => {
  it('maps the decided states', () => {
    expect(normaliseStatus('approved')).toBe('approved');
    expect(normaliseStatus('rejected')).toBe('rejected');
  });

  it('treats anything unrecognised as pending rather than dropping the row', () => {
    // `approval.status` is an unconstrained varchar(255). A row carrying junk is still a row
    // the lawyer has not decided on, so it must stay visible and actionable.
    expect(normaliseStatus('WAITING')).toBe('pending');
    expect(normaliseStatus('')).toBe('pending');
    expect(normaliseStatus(null)).toBe('pending');
    expect(normaliseStatus(undefined)).toBe('pending');
  });

  it('ignores casing and surrounding whitespace', () => {
    expect(normaliseStatus(' Approved ')).toBe('approved');
  });
});

describe('row keys', () => {
  it('keeps same-numbered rows from the two tables distinct', () => {
    // The tables have independent id sequences, so approval #1 and submission #1 both exist
    // and are different requests. A bare id as the DataGrid row id collapses them into one.
    expect(submissionRow(submission({ id: 1 })).key).not.toBe(legacyRow(approval({ id: 1 })).key);
  });

  it('gives every row in a mixed queue a unique key', () => {
    const rows = buildQueue(
      [submission({ id: 1 }), submission({ id: 2 })],
      [approval({ id: 1 }), approval({ id: 2 })],
    );
    expect(new Set(rows.map((r) => r.key)).size).toBe(4);
  });
});

describe('submissionRow', () => {
  it('carries the AI result and the single certificate key', () => {
    const row = submissionRow(submission());
    expect(row.source).toBe('submission');
    expect(row.documentKeys).toEqual(['pro-bono-uploads/abc.jpg']);
    expect(row.clientId).toBe(49);
  });

  it('carries the joined npub when the backend supplies one', () => {
    expect(submissionRow(submission({ client_npub: 'npub1abc' })).clientNpub).toBe('npub1abc');
  });

  it('tolerates a backend that predates the npub join', () => {
    // The field is additive, so an older backend simply omits it — that must not blank the row.
    expect(submissionRow(submission()).clientNpub).toBeNull();
  });

  it('flags a submission that carries a pro-bono form', () => {
    expect(submissionRow(submission({ form_data: { full_name: 'A' } })).hasForm).toBe(true);
  });

  it('treats an empty form object as a form, since the client did submit one', () => {
    // Presence, not truthiness: `{}` would be falsy-ish under a sloppy check and wrongly read
    // as a bare certificate upload.
    expect(submissionRow(submission({ form_data: {} })).hasForm).toBe(true);
  });

  it('is not a form submission when form_data is null or absent', () => {
    expect(submissionRow(submission({ form_data: null })).hasForm).toBe(false);
    expect(submissionRow(submission()).hasForm).toBe(false);
  });
});

describe('legacyRow', () => {
  it('carries both documents', () => {
    expect(legacyRow(approval()).documentKeys).toHaveLength(2);
  });

  it('drops missing or empty document slots instead of rendering blank buttons', () => {
    expect(legacyRow(approval({ document2: null })).documentKeys).toEqual([
      'pro-bono-uploads/decl.pdf',
    ]);
    expect(legacyRow(approval({ document1: '', document2: undefined })).documentKeys).toEqual([]);
  });

  it('has no applicant, no AI result and no form', () => {
    // `approval` has no client column at all, its rows never entered the AI worker, and the
    // pro-bono form only ever lands on screening_submissions.
    const row = legacyRow(approval());
    expect(row.clientId).toBeNull();
    expect(row.clientNpub).toBeNull();
    expect(row.hasForm).toBe(false);
  });
});

describe('buildQueue', () => {
  it('interleaves both sources newest first', () => {
    const rows = buildQueue(
      [submission({ id: 1, created_at: '2026-08-20T10:00:00Z' })],
      [approval({ id: 9, created_at: '2026-08-21T10:00:00Z' })],
    );
    expect(rows.map((r) => r.key)).toEqual(['appr-9', 'sub-1']);
  });

  it('sorts undated rows last rather than to the top', () => {
    const rows = buildQueue(
      [submission({ id: 1, created_at: '2026-08-20T10:00:00Z' })],
      [approval({ id: 9, created_at: null })],
    );
    expect(rows[rows.length - 1].key).toBe('appr-9');
  });

  it('works when either source is empty', () => {
    expect(buildQueue([submission()], [])).toHaveLength(1);
    expect(buildQueue([], [approval()])).toHaveLength(1);
    expect(buildQueue([], [])).toEqual([]);
  });
});

describe('savableFiles', () => {
  it('lists the certificate and the signed declaration column', () => {
    const row = submissionRow(submission({ signed_declaration_key: 'pro-bono-uploads/12/signed.jpg' }));
    expect(savableFiles(row)).toEqual([
      { key: 'pro-bono-uploads/abc.jpg', label: 'certificate' },
      { key: 'pro-bono-uploads/12/signed.jpg', label: 'signed-declaration' },
    ]);
  });

  it('ignores a key left in form_data: only the tracked column is served', () => {
    const row = submissionRow(
      submission({ form_data: { signed_declaration_key: 'pro-bono-uploads/12/signed.jpg' } }),
    );
    expect(savableFiles(row).map((f) => f.key)).toEqual(['pro-bono-uploads/abc.jpg']);
  });

  it.each([
    'https://evil.example/x.pdf',
    'identity/lawyer-9/id-card.jpg',
    'pro-bono-uploads/../identity/id-card.jpg',
    '//evil.example/x',
  ])('ignores a signed key outside the upload shape: %s', (bad) => {
    const row = submissionRow(submission({ signed_declaration_key: bad }));
    expect(savableFiles(row).map((f) => f.key)).toEqual(['pro-bono-uploads/abc.jpg']);
  });

  it('is just the certificate when no signed copy was uploaded', () => {
    expect(savableFiles(submissionRow(submission())).map((f) => f.key)).toEqual(['pro-bono-uploads/abc.jpg']);
  });

  it("numbers a legacy approval's two loose documents", () => {
    expect(savableFiles(legacyRow(approval())).map((f) => f.label)).toEqual(['document-1', 'document-2']);
  });
});

describe('formRemovalDate', () => {
  it('is the soft-delete stamp plus the retention window', () => {
    const row = submissionRow(submission({ form_soft_deleted_at: '2026-10-01T00:00:00Z' }));
    expect(formRemovalDate(row)?.toISOString()).toBe('2026-10-08T00:00:00.000Z');
  });

  it('is null when the row was never stamped or the stamp is unreadable', () => {
    expect(formRemovalDate(submissionRow(submission()))).toBeNull();
    expect(formRemovalDate(submissionRow(submission({ form_soft_deleted_at: 'nope' })))).toBeNull();
  });
});

describe('formsAwaitingDownload', () => {
  it('counts approved forms still held, with the earliest removal date', () => {
    const result = formsAwaitingDownload([
      submission({ id: 1, status: 'approved', form_data: { a: 1 }, form_soft_deleted_at: '2026-10-03T00:00:00Z' }),
      submission({ id: 2, status: 'approved', form_data: { a: 1 }, form_soft_deleted_at: '2026-10-01T00:00:00Z' }),
      // Already hard-deleted, still pending, and a plain certificate: none count.
      submission({ id: 3, status: 'approved', form_data: null, form_soft_deleted_at: '2026-09-01T00:00:00Z' }),
      submission({ id: 4, status: 'pending', form_data: { a: 1 } }),
      submission({ id: 5, status: 'approved' }),
    ]);
    expect(result.ids).toEqual([1, 2]);
    expect(result.earliest?.toISOString()).toBe('2026-10-08T00:00:00.000Z');
  });

  it('is empty when nothing is waiting', () => {
    expect(formsAwaitingDownload([])).toEqual({ ids: [], earliest: null });
  });
});


// Outside the Philippines a request has no Certificate of Indigency (migration 113): the lawyer
// weighs the client's country, whether their device was in the Philippines, and their reason.
describe('a Pro Bono request from outside the Philippines', () => {
  const outside = submission({
    certificate_key: null,
    client_country: 'JP',
    location_check: 'outside_philippines',
    reason: 'I lost my job and cannot pay for a lawyer.',
  });

  it('carries the country, location check and reason', () => {
    const row = submissionRow(outside);
    expect(row.clientCountry).toBe('JP');
    expect(row.locationCheck).toBe('outside_philippines');
    expect(row.reason).toBe('I lost my job and cannot pay for a lawyer.');
    expect(row.documentKeys).toEqual([]);
  });

  it('is marked as having no certificate', () => {
    expect(submissionRow(outside).withoutCertificate).toBe(true);
    expect(submissionRow(submission()).withoutCertificate).toBe(false);
  });

  it('defaults to nothing on an older row or a legacy approval', () => {
    const old = submissionRow(submission());
    expect([old.clientCountry, old.locationCheck, old.reason]).toEqual([null, null, null]);
    const legacy = legacyRow(approval());
    expect([legacy.clientCountry, legacy.locationCheck, legacy.reason, legacy.withoutCertificate]).toEqual([null, null, null, false]);
  });
});

describe('a request from outside the Philippines', () => {
  const abroad = (over: Partial<ScreeningSubmission> = {}) =>
    submissionRow(submission({ certificate_key: null, client_country: 'JP', reason: 'No income', ...over }));

  it('names the country, not "outside", and says why there is no certificate', () => {
    const wording = abroadWording(abroad({ location_check: 'outside_philippines' }));
    expect(wording.label).toBe('Pro Bono request · 🇯🇵 Japan');
    expect(wording.caption).toBe('No certificate is required there. Its code does not count toward your 60.');
  });

  it('warns only when the phone was in the Philippines when asking', () => {
    expect(abroadWording(abroad({ location_check: 'in_philippines' })).warning).toBe(
      'Their phone was in the Philippines when they asked. You may ask them for a Certificate of Indigency.',
    );
    expect(abroadWording(abroad({ location_check: 'outside_philippines' })).warning).toBeNull();
    expect(abroadWording(abroad({ location_check: 'not_checked' })).warning).toBeNull();
  });

  it('tells the lawyer on approval that the code is not counted', () => {
    expect(approveConfirmMessage(abroad())).toBe(
      'This will mark the request as approved. Approving gives this client a new Pro Bono code. It does not count toward your 60.',
    );
    expect(approveConfirmMessage(submissionRow(submission()))).toBe('This will mark the request as approved.');
  });
});
