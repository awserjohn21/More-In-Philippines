import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

import api from '../../components/Utils/apiClient';
import LawyerReviewDetail from '../../components/SuperAdmin/LawyerOnboarding/LawyerReviewDetail';

jest.mock('../../components/Utils/apiClient', () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn() },
  extractApiError: jest.fn(() => 'server said no'),
  extractApiErrorCode: jest.fn((e: { code?: string }) => e?.code),
}));
jest.mock('../../components/Utils/AlertContext', () => ({ showAlert: jest.fn() }));
jest.mock('../../components/SuperAdmin/hostChrome', () => ({
  HostPageHeader: ({ title, right }: { title: string; right?: React.ReactNode }) => (
    <header>
      <h1>{title}</h1>
      {right}
    </header>
  ),
}));

import { showAlert } from '../../components/Utils/AlertContext';

const mockedApi = api as unknown as { get: jest.Mock; post: jest.Mock };

function detail(overrides: Record<string, unknown> = {}) {
  return {
    user_id: 1,
    npub: 'npub1lawyer',
    approval_status: 'approved',
    rejection_feedback: null,
    reviewed_at: null,
    full_name: 'Atty Test',
    country: 'Philippines',
    lawyer_registry_website: null,
    created_at: '2026-06-16T00:00:00Z',
    account_created_at: '2026-06-16T00:00:00Z',
    last_login_at: null,
    submission_id: 7,
    submission_status: 'completed',
    profile_pic_url: null,
    id_card_url: 'data:image/png;base64,AA==',
    affidavit_url: null,
    selfie_url: 'data:image/png;base64,AA==',
    face_match_distance: null,
    verified_registry_url: null,
    submissions: [],
    ...overrides,
  };
}

function renderPage(data: Record<string, unknown>) {
  mockedApi.get.mockResolvedValue({ data });
  return render(
    <MemoryRouter initialEntries={['/host/lawyers/npub1lawyer']}>
      <Routes>
        <Route path="/host/lawyers/:npub" element={<LawyerReviewDetail />} />
      </Routes>
    </MemoryRouter>
  );
}

describe('LawyerReviewDetail actions', () => {
  beforeEach(() => {
    // jsdom has no object-URL support; the page revokes URLs on every effect cleanup.
    URL.revokeObjectURL = jest.fn();
    mockedApi.get.mockReset();
    mockedApi.post.mockReset();
    (showAlert as jest.Mock).mockReset();
  });

  it('revoke shows the held bookings', async () => {
    renderPage(detail());
    mockedApi.post.mockResolvedValue({
      data: {
        status: 'revoked',
        upcoming_bookings: [
          { slot_id: 42, client_id: 9, start_time: '2026-11-01T09:00:00Z', end_time: '2026-11-01T10:00:00Z', status: 'booked' },
        ],
      },
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Revoke verification' }));
    fireEvent.change(screen.getByLabelText(/Reason/), { target: { value: 'lost licence' } });
    fireEvent.click(screen.getByRole('button', { name: 'Revoke' }));

    expect(await screen.findByText(/on hold — handle them manually/)).toBeInTheDocument();
    expect(screen.getByText(/Slot 42/)).toBeInTheDocument();
    expect(mockedApi.post).toHaveBeenCalledWith(
      '/api/host/lawyers/npub1lawyer/revoke',
      { reason: 'lost licence' }
    );
  });

  it('the revoke dialog says the reason is shown to the lawyer', async () => {
    renderPage(detail());
    fireEvent.click(await screen.findByRole('button', { name: 'Revoke verification' }));
    expect(screen.getByText(/shown to the lawyer in the MoreInLaw app, word for word/)).toBeInTheDocument();
  });

  it('shows the key-reported-lost chip and guidance for a compromised key', async () => {
    renderPage(detail({ approval_status: 'pending', verification_status: 'compromised' }));
    expect(await screen.findByText('Key reported lost')).toBeInTheDocument();
    expect(screen.getByText(/can't be verified again\. Ask the lawyer to verify with a new key/)).toBeInTheDocument();
  });

  it('links a compromised lawyer to their lost-key report, and shows no link without one', async () => {
    mockedApi.get.mockResolvedValue({
      data: detail({
        approval_status: 'pending',
        verification_status: 'compromised',
        lost_key_report_id: 5,
        lost_key_report_status: 'pending',
      }),
    });
    render(
      <MemoryRouter initialEntries={['/host/lawyers/npub1lawyer']}>
        <Routes>
          <Route path="/host/lawyers/:npub" element={<LawyerReviewDetail />} />
          <Route path="/host/lawyers/lost-keys/:id" element={<div>report page</div>} />
        </Routes>
      </MemoryRouter>
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Open lost-key report' }));
    expect(await screen.findByText('report page')).toBeInTheDocument();
  });

  it('shows no report link for a compromised lawyer without a report', async () => {
    renderPage(detail({ approval_status: 'pending', verification_status: 'compromised' }));
    await screen.findByText('Key reported lost');
    expect(screen.queryByRole('button', { name: 'Open lost-key report' })).not.toBeInTheDocument();
  });

  it('the lost-key checkbox sends lost_device: true', async () => {
    renderPage(detail());
    mockedApi.post.mockResolvedValue({ data: { status: 'revoked', upcoming_bookings: [] } });
    fireEvent.click(await screen.findByRole('button', { name: 'Revoke verification' }));
    fireEvent.click(screen.getByLabelText(/Lost or stolen key/));
    fireEvent.click(screen.getByRole('button', { name: 'Revoke' }));

    await waitFor(() =>
      expect(mockedApi.post).toHaveBeenCalledWith(
        '/api/host/lawyers/npub1lawyer/revoke',
        { lost_device: true }
      )
    );
  });

  it('reopen shows a friendly message when evidence is destroyed', async () => {
    renderPage(detail({ approval_status: 'rejected', submission_status: 'rejected' }));
    mockedApi.post.mockRejectedValue({ code: 'EVIDENCE_DESTROYED' });
    fireEvent.click(await screen.findByRole('button', { name: 'Reopen for appeal' }));

    await waitFor(() =>
      expect(showAlert).toHaveBeenCalledWith(expect.stringMatching(/evidence .* deleted/), 'danger')
    );
  });

  it('ibp check with an existing account shows the link panel and links', async () => {
    renderPage(detail({ approval_status: 'pending', submission_status: 'pending' }));
    mockedApi.post.mockResolvedValueOnce({
      data: {
        valid: true,
        name: 'ATTY TEST',
        roll_number: '12345',
        photo_base64: null,
        registry_url: 'https://ibp.example/12345',
        linking_enabled: true,
        existing_account: { npub: 'npub1old', approval_status: 'approved', verification_status: 'verified' },
      },
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Check IBP registry' }));

    expect(await screen.findByText('Possible existing account')).toBeInTheDocument();
    expect(screen.getByText('npub1old')).toBeInTheDocument();

    mockedApi.post.mockResolvedValueOnce({ data: { status: 'linked', npub: 'npub1old' } });
    fireEvent.click(screen.getByRole('button', { name: 'Link to this account' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Link accounts' }));

    await waitFor(() =>
      expect(mockedApi.post).toHaveBeenLastCalledWith(
        '/api/host/lawyers/npub1old/link',
        { new_npub: 'npub1lawyer', submission_id: 7 }
      )
    );
  });

  it('a watermark match shows the guidance and offers linking to another account', async () => {
    renderPage(
      detail({
        approval_status: 'pending',
        submission_status: 'pending',
        watermark_match: {
          npub: 'npub1old',
          approval_status: 'approved',
          verification_status: 'active',
          same_account: false,
          issuer_this_instance: true,
        },
      })
    );
    expect(await screen.findByText(/Matches the approved watermarked copy of/)).toBeInTheDocument();
    expect(screen.getByText('npub1old')).toBeInTheDocument();
    expect(screen.getByText('Compare the fresh selfie with the stamped ID.')).toBeInTheDocument();

    mockedApi.post.mockResolvedValueOnce({ data: { status: 'linked', npub: 'npub1old' } });
    fireEvent.click(screen.getByRole('button', { name: 'Link to this account' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Link accounts' }));
    await waitFor(() =>
      expect(mockedApi.post).toHaveBeenCalledWith('/api/host/lawyers/npub1old/link', {
        new_npub: 'npub1lawyer',
        submission_id: 7,
      })
    );
  });

  it('a same-account match offers no link', async () => {
    renderPage(
      detail({
        approval_status: 'pending',
        watermark_match: {
          npub: 'npub1lawyer',
          approval_status: 'approved',
          verification_status: 'active',
          same_account: true,
          issuer_this_instance: true,
        },
      })
    );
    expect(await screen.findByText(/Matches the approved watermarked copy of/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Link to this account' })).not.toBeInTheDocument();
  });

  it('a stamp from another instance says to verify with that Host', async () => {
    renderPage(
      detail({
        approval_status: 'pending',
        watermark_match: {
          npub: null,
          approval_status: null,
          verification_status: null,
          same_account: false,
          issuer: 'abcdef0123456789',
          issuer_this_instance: false,
        },
      })
    );
    expect(await screen.findByText(/Watermark issued by another instance/)).toBeInTheDocument();
    expect(screen.getByText(/verify with that Host/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Link to this account' })).not.toBeInTheDocument();
  });

  it('an approved application shows the released record, not the documents', async () => {
    renderPage(
      detail({
        approval_status: 'approved',
        submission_status: 'approved',
        evidence_released: true,
        approved_hash: 'ab'.repeat(32),
        id_card_url: null,
        selfie_url: null,
      })
    );
    expect(await screen.findByText('Documents released to the lawyer')).toBeInTheDocument();
    expect(screen.getByText('ab'.repeat(32))).toBeInTheDocument();
    expect(screen.queryByText('ID Card / Registry Photo')).not.toBeInTheDocument();
    expect(screen.queryByText('AI Affidavit Screening')).not.toBeInTheDocument();
    expect(screen.getByText('watermarked copy').tagName).toBe('STRONG');
    expect(screen.getByText("Waiting for the lawyer's VD app to download it.")).toBeInTheDocument();
  });

  it('an approved application shows when the VD app downloaded the copy', async () => {
    renderPage(
      detail({
        approval_status: 'approved',
        submission_status: 'approved',
        evidence_released: true,
        approved_hash: 'ab'.repeat(32),
        watermark_fetched_at: '2026-03-04T10:00:00Z',
        watermark_fetch_count: 3,
        id_card_url: null,
        selfie_url: null,
      })
    );
    expect(await screen.findByText(/Delivered to the lawyer's VD app on/)).toHaveTextContent('downloaded 3 times');
    expect(screen.queryByText(/Waiting for the lawyer's VD app/)).not.toBeInTheDocument();
  });
});
