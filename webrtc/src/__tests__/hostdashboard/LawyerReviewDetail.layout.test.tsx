import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

import api from '../../components/Utils/apiClient';
import { copyTextToClipboard } from '../../components/Utils/clipboard';
import LawyerReviewDetail from '../../components/SuperAdmin/LawyerOnboarding/LawyerReviewDetail';

jest.mock('../../components/Utils/apiClient', () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn() },
  extractApiError: jest.fn(() => 'server said no'),
  extractApiErrorCode: jest.fn((e: { code?: string }) => e?.code),
}));
jest.mock('../../components/Utils/AlertContext', () => ({ showAlert: jest.fn() }));
jest.mock('../../components/Utils/clipboard', () => ({ copyTextToClipboard: jest.fn() }));
jest.mock('../../components/SuperAdmin/hostChrome', () => ({
  HostPageHeader: ({ title, right }: { title: string; right?: React.ReactNode }) => (
    <header>
      <h1>{title}</h1>
      {right}
    </header>
  ),
}));

import { showAlert } from '../../components/Utils/AlertContext';

jest.setTimeout(20000);

const mockedApi = api as unknown as { get: jest.Mock; post: jest.Mock };

/** A pending application like the one the Host sees: ID card and affidavit only, the web check
 * found no match, and nothing else has been done yet. */
function detail(overrides: Record<string, unknown> = {}) {
  return {
    user_id: 1,
    npub: 'npub1lawyer',
    approval_status: 'pending',
    rejection_feedback: null,
    reviewed_at: null,
    full_name: 'Atty Test',
    country: 'United States',
    lawyer_registry_website: null,
    created_at: '2026-08-03T00:00:00Z',
    account_created_at: '2026-06-16T00:00:00Z',
    last_login_at: null,
    submission_id: 7,
    submission_status: 'pending',
    profile_pic_url: null,
    id_card_url: 'data:image/png;base64,AA==',
    affidavit_url: 'data:image/png;base64,AA==',
    selfie_url: null,
    face_match_distance: null,
    verified_registry_url: null,
    generic_verification_state: 'completed',
    generic_verification_matched: false,
    generic_verification_confidence: 0,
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

const OPEN_WARNING = '5 checks still open. Approving skips them.';

describe('LawyerReviewDetail decision rail', () => {
  beforeEach(() => {
    URL.revokeObjectURL = jest.fn();
    mockedApi.get.mockReset();
    mockedApi.post.mockReset();
    (showAlert as jest.Mock).mockReset();
    (copyTextToClipboard as jest.Mock).mockReset();
  });

  it('pending: the checklist panel holds the counts and both decision buttons', async () => {
    renderPage(detail());
    const panel = await screen.findByRole('complementary', { name: 'Review checklist' });
    expect(within(panel).getByText('2 of 7 clear')).toBeInTheDocument();
    expect(within(panel).getByText(OPEN_WARNING)).toBeInTheDocument();
    expect(within(panel).getByRole('button', { name: 'Approve application' })).toBeInTheDocument();
    expect(within(panel).getByRole('button', { name: 'Reject application' })).toBeInTheDocument();
  });

  it('approve posts the submission and needs no confirmation', async () => {
    mockedApi.post.mockResolvedValue({ data: {} });
    renderPage(detail());
    fireEvent.click(await screen.findByRole('button', { name: 'Approve application' }));
    await waitFor(() =>
      expect(mockedApi.post).toHaveBeenCalledWith('/api/host/lawyers/npub1lawyer/approve', {
        submission_id: 7,
      }),
    );
  });

  it('reject opens a dialog that needs a reason and a part to change', async () => {
    mockedApi.post.mockResolvedValue({ data: {} });
    renderPage(detail());
    fireEvent.click(await screen.findByRole('button', { name: 'Reject application' }));

    const dialog = await screen.findByRole('dialog', { name: 'Reject application' });
    const confirm = within(dialog).getByRole('button', { name: 'Confirm rejection' });
    expect(confirm).toBeDisabled();

    fireEvent.change(within(dialog).getByRole('textbox', { name: /Reason \(required\)/ }), {
      target: { value: 'Documents unreadable' },
    });
    // The phone app resumes at the parts sent here, so a rejection must name one.
    expect(confirm).toBeDisabled();
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Affidavit' }));
    expect(confirm).toBeEnabled();
    fireEvent.click(confirm);

    await waitFor(() =>
      expect(mockedApi.post).toHaveBeenCalledWith('/api/host/lawyers/npub1lawyer/reject', {
        feedback: 'Documents unreadable',
        submission_id: 7,
        parts: ['affidavit'],
      }),
    );
  });

  it('cancel closes the reject dialog without posting', async () => {
    renderPage(detail());
    fireEvent.click(await screen.findByRole('button', { name: 'Reject application' }));
    const dialog = await screen.findByRole('dialog', { name: 'Reject application' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(mockedApi.post).not.toHaveBeenCalled();
  });

  it('no open checks hides the warning', async () => {
    // No submission id hides the IBP card, so its check drops out of the list.
    renderPage(
      detail({
        submission_id: null,
        selfie_url: 'data:image/png;base64,AA==',
        profile_pic_url: 'data:image/png;base64,AA==',
        face_match_distance: 0.3,
        generic_verification_matched: true,
      }),
    );
    const panel = await screen.findByRole('complementary', { name: 'Review checklist' });
    expect(within(panel).getByText('6 of 6 clear')).toBeInTheDocument();
    expect(screen.queryByText(/checks still open/)).not.toBeInTheDocument();
  });

  it('approved: the panel is a decision summary, not a checklist', async () => {
    renderPage(detail({ approval_status: 'approved', submission_status: 'approved' }));
    expect(await screen.findByRole('button', { name: 'Revoke verification' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve application' })).not.toBeInTheDocument();
    expect(screen.queryByText('Review checklist')).not.toBeInTheDocument();
  });

  it('copy npub', async () => {
    (copyTextToClipboard as jest.Mock).mockResolvedValue(true);
    renderPage(detail());
    fireEvent.click(await screen.findByRole('button', { name: 'Copy npub' }));
    await waitFor(() => expect(showAlert).toHaveBeenCalledWith('npub copied.', 'success'));
    expect(copyTextToClipboard).toHaveBeenCalledWith('npub1lawyer');
  });

  it('the face-match hint shows when there is no live-check photo', async () => {
    renderPage(detail());
    expect(
      await screen.findByText('Needs a live-check photo to compare with the ID card.'),
    ).toBeInTheDocument();
  });

  describe('photo viewer', () => {
    const PNG = 'data:image/png;base64,AA==';
    const thumb = (name: RegExp) => screen.getByRole('button', { name });

    it('starts on the ID card and marks it as the one being viewed', async () => {
      renderPage(detail());
      expect(await screen.findByAltText('ID Card / Registry Photo')).toBeInTheDocument();
      expect(thumb(/^ID card/)).toHaveAttribute('aria-pressed', 'true');
      expect(thumb(/^Live-check/)).toHaveAttribute('aria-pressed', 'false');
      expect(thumb(/^Profile photo/)).toHaveAttribute('aria-pressed', 'false');
    });

    it('selecting a thumbnail shows that photo large', async () => {
      renderPage(detail({ selfie_url: PNG }));
      await screen.findByAltText('ID Card / Registry Photo');
      fireEvent.click(thumb(/^Live-check/));

      expect(screen.getByAltText('Live-check Photo')).toBeInTheDocument();
      expect(screen.queryByAltText('ID Card / Registry Photo')).not.toBeInTheDocument();
      expect(thumb(/^Live-check/)).toHaveAttribute('aria-pressed', 'true');
      expect(thumb(/^ID card/)).toHaveAttribute('aria-pressed', 'false');
    });

    it('a photo that was not provided says so in the viewer', async () => {
      renderPage(detail());
      await screen.findByAltText('ID Card / Registry Photo');
      fireEvent.click(thumb(/^Profile photo/));

      expect(screen.getByText('The applicant has not added a profile photo.')).toBeInTheDocument();
      expect(screen.queryByRole('img', { name: 'Profile Photo' })).not.toBeInTheDocument();

      fireEvent.click(thumb(/^Live-check/));
      expect(screen.getByText(/has not taken a live-check photo, so face match can't run/)).toBeInTheDocument();
    });

    it('clicking the large photo still opens the full-size viewer', async () => {
      renderPage(detail());
      fireEvent.click(await screen.findByAltText('ID Card / Registry Photo'));
      expect(await screen.findByAltText('Full size preview')).toBeInTheDocument();
    });

    it('a released application has no photo viewer', async () => {
      renderPage(detail({ approval_status: 'approved', evidence_released: true, approved_hash: 'ab'.repeat(32) }));
      await screen.findByText('Documents released to the lawyer');
      expect(screen.queryByRole('group', { name: 'Choose which photo to view' })).not.toBeInTheDocument();
    });
  });

  describe('on a phone', () => {
    const realMatchMedia = window.matchMedia;
    beforeEach(() => {
      window.matchMedia = ((query: string) => ({
        matches: true,
        media: query,
        onchange: null,
        addEventListener: jest.fn(),
        removeEventListener: jest.fn(),
        addListener: jest.fn(),
        removeListener: jest.fn(),
        dispatchEvent: jest.fn(),
      })) as unknown as typeof window.matchMedia;
    });
    afterEach(() => {
      window.matchMedia = realMatchMedia;
    });

    it('the summary collapses and the bottom bar holds the buttons', async () => {
      renderPage(detail());
      const summary = await screen.findByRole('button', { name: /Review checklist/ });
      expect(summary).toHaveTextContent('5 of 7 checks still open');
      expect(summary).toHaveAttribute('aria-expanded', 'false');
      expect(screen.queryByTestId('review-checklist-list')).not.toBeInTheDocument();

      fireEvent.click(summary);
      expect(summary).toHaveAttribute('aria-expanded', 'true');
      expect(screen.getByTestId('review-checklist-list')).toBeInTheDocument();

      const bar = screen.getByRole('region', { name: 'Decision' });
      expect(within(bar).getByRole('button', { name: 'Approve application' })).toBeInTheDocument();
      expect(within(bar).getByRole('button', { name: 'Reject application' })).toBeInTheDocument();
      expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
    });
  });
});
