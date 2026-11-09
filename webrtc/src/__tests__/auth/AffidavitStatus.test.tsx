import * as fs from 'fs';
import * as path from 'path';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import AffidavitStatus, { MAX_AFFIDAVIT_ATTEMPTS } from '../../components/ProfileSettings/components/AffidavitStatus';
import { useAffidavitState, useIdState } from '../../components/States/AuthStates';
import { listAffidavitSubmissions, getLawyerApprovalStatus } from '../../components/Screening/affidavitApi';
import { fetchMetadata } from '../../components/Utils/NostrUtilsGlobal';
import { publishMetadata } from '../../components/Utils/NostrUtilsMan';
import { publishMetadataExtension } from '../../components/Utils/NostrUtilsExt';
import { SignupProps, SignupFaceProps } from '../../components/Props/SignupProps';

jest.mock('../../components/Screening/affidavitApi', () => ({
  ...jest.requireActual('../../components/Screening/affidavitApi'),
  listAffidavitSubmissions: jest.fn(),
  getLawyerApprovalStatus: jest.fn(),
}));

jest.mock('../../components/Utils/NostrUtilsGlobal', () => ({
  convertToHex: jest.fn((npub: string) => `hex-${npub}`),
  fetchMetadata: jest.fn(),
}));

// AffidavitStatus now imports these directly (for the registry-website save
// action), both of which transitively pull in nostr-tools — an ESM-only
// package Jest's transform can't parse, same reason every other test file
// touching Nostr publishing mocks it.
jest.mock('../../components/Utils/NostrUtilsMan', () => ({
  publishMetadata: jest.fn(),
}));

jest.mock('../../components/Utils/NostrUtilsExt', () => ({
  publishMetadataExtension: jest.fn(),
}));

// Has its own tests; here it would need a Router and the API.
jest.mock('../../components/ProfileSettings/components/PreviousAccountCard', () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock('../../components/Utils/AlertContext', () => ({
  showAlert: jest.fn(),
}));

// The four step components are covered by their own dedicated test files
// (IdVerification.test.tsx, AffidavitGenerationLiveness.test.tsx,
// FaceVerification.test.tsx — AffidavitScreening has none yet) — mocked here
// as simple stand-ins so these tests focus purely on AffidavitStatus's own
// responsibility: launching the flow, wiring the right props into each step,
// and reacting to their callbacks.
jest.mock('../../components/Admin/Auth/signup/idVerification', () => ({
  __esModule: true,
  default: ({ onNext, onPrev }: SignupProps) => (
    <div>
      <span>MOCK_ID_VERIFICATION</span>
      <button onClick={onNext}>mock-id-next</button>
      <button onClick={onPrev}>mock-id-prev</button>
    </div>
  ),
}));

jest.mock('../../components/Admin/Auth/signup/affidavitGeneration', () => ({
  __esModule: true,
  default: ({ onNext, onPrev, mode, onFinish }: SignupProps & { mode?: string; onFinish?: () => void }) => (
    <div>
      <span>MOCK_AFFIDAVIT_GENERATION mode={mode}</span>
      <button onClick={onNext}>mock-generate-next</button>
      <button onClick={onPrev}>mock-generate-prev</button>
      <button onClick={onFinish}>mock-generate-finish</button>
    </div>
  ),
}));

jest.mock('../../components/Admin/Auth/signup/affidavitScreening', () => ({
  __esModule: true,
  default: ({ onNext, onPrev }: SignupProps) => (
    <div>
      <span>MOCK_AFFIDAVIT_SCREENING</span>
      <button onClick={onNext}>mock-screening-next</button>
      <button onClick={onPrev}>mock-screening-prev</button>
    </div>
  ),
}));

jest.mock('../../components/Admin/Auth/signup/faceVerification', () => ({
  __esModule: true,
  default: ({ npub, isExisting, onComplete, onPrev }: SignupFaceProps) => (
    <div>
      <span>MOCK_FACE_VERIFICATION npub={npub} isExisting={String(isExisting)}</span>
      <button onClick={onComplete}>mock-face-complete</button>
      <button onClick={onPrev}>mock-face-prev</button>
    </div>
  ),
}));

const mockedListSubmissions = listAffidavitSubmissions as jest.Mock;
const mockedGetApprovalStatus = getLawyerApprovalStatus as jest.Mock;
const mockedFetchMetadata = fetchMetadata as jest.Mock;
const mockedPublishMetadata = publishMetadata as jest.Mock;
const mockedPublishMetadataExtension = publishMetadataExtension as jest.Mock;

const NPUB = 'npub1testlawyer';

describe('AffidavitStatus', () => {
  beforeEach(() => {
    useAffidavitState.setState({
      formData: {
        npub: '', submissionId: null, fullName: '', country: '', address: '',
        idCardImage: '', lawyerRegistryWebsite: '', verifiedRegistryUrl: '',
        generatedPdfBlob: null, uploadedAffidavit: '', affidavitKey: '', idCardKey: '',
      },
      // The wizard position now lives in the store so it survives Profile.tsx
      // unmounting this tab. It therefore also survives between tests — reset it, or a
      // test that opens the flow leaves every later test rendering mid-wizard.
      flow: { open: false, step: 'id', mode: 'submit' },
    });
    useIdState.setState({ formData: { id: '', liveCheckPhoto: '' } });
    mockedListSubmissions.mockReset();
    // Neutral default (no decision yet) so tests that don't care about approval
    // status don't need to set this up themselves.
    mockedGetApprovalStatus.mockReset().mockResolvedValue({ approval_status: 'pending', rejection_feedback: null });
    // The registry-website field fetches metadata on every mount now, not just
    // after clicking the CTA — give it a harmless default so tests that don't
    // care about the registry field don't need to set this up themselves.
    mockedFetchMetadata.mockReset().mockResolvedValue(null);
    mockedPublishMetadata.mockReset();
    mockedPublishMetadataExtension.mockReset();
    localStorage.clear();
  });

  it('shows a loading spinner while the initial fetch is in flight', async () => {
    let resolveFn: (v: unknown[]) => void = () => {};
    mockedListSubmissions.mockReturnValue(new Promise((resolve) => { resolveFn = resolve; }));

    render(<AffidavitStatus npub={NPUB} />);

    expect(screen.getByRole('progressbar')).toBeInTheDocument();
    resolveFn([]);
    await waitFor(() => expect(screen.queryByRole('progressbar')).not.toBeInTheDocument());
  });

  it('shows an error message if fetching submissions fails', async () => {
    mockedListSubmissions.mockRejectedValue(new Error('network error'));

    render(<AffidavitStatus npub={NPUB} />);

    expect(await screen.findByText("Couldn't load your affidavit status. Try again later.")).toBeInTheDocument();
  });

  it('shows the CTA card when there is no existing submission', async () => {
    mockedListSubmissions.mockResolvedValue([]);

    render(<AffidavitStatus npub={NPUB} />);

    expect(await screen.findByText(/haven't submitted an Affidavit of Lawyer yet/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Generate Affidavit' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Submit Affidavit' })).toBeInTheDocument();
  });

  it('shows the status card (chip, affidavit preview, download link) for an existing submission, and rejection feedback only when rejected', async () => {
    // affidavit_key/id_card_key are always data:image/jpeg while S3 is disabled —
    // compressImage re-encodes every upload to JPEG regardless of source type.
    mockedListSubmissions.mockResolvedValue([
      {
        id: 1, lawyer_id: 5, affidavit_key: 'data:image/jpeg;base64,AFF',
        id_card_key: 'data:image/jpeg;base64,IDCARD', full_name: 'Juan Dela Cruz',
        country: 'Philippines', address: '123 Main St', lawyer_registry_website: 'https://myibp.ph',
        status: 'rejected', reviewer_notes: 'Blurry ID photo', created_at: '2026-01-01T00:00:00Z',
      },
    ]);
    // The chip and feedback alert read from the separate approval-status fetch, not
    // from the submission's own AI-screening `status`/`reviewer_notes` fields.
    mockedGetApprovalStatus.mockResolvedValue({ approval_status: 'rejected', rejection_feedback: 'Blurry ID photo' });

    render(<AffidavitStatus npub={NPUB} />);

    expect(await screen.findByText('Rejected')).toBeInTheDocument();
    expect(screen.getByText('Blurry ID photo')).toBeInTheDocument();
    expect(screen.getByAltText('Affidavit of Lawyer document')).toHaveAttribute('src', 'data:image/jpeg;base64,AFF');
    const downloadLink = screen.getByRole('link', { name: /Download Affidavit/ });
    expect(downloadLink).toHaveAttribute('href', 'data:image/jpeg;base64,AFF');
    // EXTRA-2: extension is derived from the data-URL MIME type, not hardcoded — a
    // JPEG data URL must not be downloaded with a misleading ".pdf" name.
    expect(downloadLink).toHaveAttribute('download', 'Affidavit_of_Lawyer_Juan_Dela_Cruz.jpg');
  });

  it('does not show a rejection alert for an approved submission', async () => {
    mockedListSubmissions.mockResolvedValue([
      {
        id: 1, affidavit_key: 'data:image/jpeg;base64,AFF', id_card_key: 'data:image/jpeg;base64,IDCARD',
        full_name: 'Juan Dela Cruz', country: 'Philippines', address: '123 Main St',
        lawyer_registry_website: 'https://myibp.ph', status: 'approved', created_at: '2026-01-01T00:00:00Z',
      },
    ]);
    mockedGetApprovalStatus.mockResolvedValue({ approval_status: 'approved', rejection_feedback: null });

    render(<AffidavitStatus npub={NPUB} />);

    expect(await screen.findByText('Approved')).toBeInTheDocument();
    expect(screen.queryByText(/reviewer/i)).not.toBeInTheDocument();
  });

  it('shows a pending status chip with no rejection alert while awaiting review', async () => {
    mockedListSubmissions.mockResolvedValue([
      {
        id: 1, affidavit_key: 'data:image/jpeg;base64,AFF', id_card_key: 'data:image/jpeg;base64,IDCARD',
        full_name: 'Juan Dela Cruz', country: 'Philippines', address: '123 Main St',
        lawyer_registry_website: 'https://myibp.ph', status: 'pending', created_at: '2026-01-01T00:00:00Z',
      },
    ]);
    mockedGetApprovalStatus.mockResolvedValue({ approval_status: 'pending', rejection_feedback: null });

    render(<AffidavitStatus npub={NPUB} />);

    expect(await screen.findByText('Pending review')).toBeInTheDocument();
    expect(screen.queryByText(/reviewer/i)).not.toBeInTheDocument();
  });

  it('shows the attempt-cap warning once MAX_AFFIDAVIT_ATTEMPTS is reached, regardless of approval status', async () => {
    // G4 regression guard: the cap used to be gated on approval_status === "rejected"
    // too, even though the server's cap is status-independent. Using "approved" here
    // (not "rejected") is the point — this must show the cap warning either way.
    const submission = {
      id: 1, affidavit_key: 'data:image/jpeg;base64,AFF', id_card_key: 'data:image/jpeg;base64,IDCARD',
      full_name: 'Juan Dela Cruz', country: 'Philippines', address: '123 Main St',
      lawyer_registry_website: 'https://myibp.ph', status: 'approved', created_at: '2026-01-01T00:00:00Z',
    };
    mockedListSubmissions.mockResolvedValue(Array(MAX_AFFIDAVIT_ATTEMPTS).fill(submission));
    mockedGetApprovalStatus.mockResolvedValue({ approval_status: 'approved', rejection_feedback: null });

    render(<AffidavitStatus npub={NPUB} />);

    expect(await screen.findByText(/reached the maximum number of submission attempts/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Generate Affidavit' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Resubmit Affidavit|Replace ID Photo/ })).not.toBeInTheDocument();
  });

  it('launches the flow from the CTA, prefilling name/country/address from Nostr metadata', async () => {
    mockedListSubmissions.mockResolvedValue([]);
    mockedFetchMetadata.mockResolvedValue({ display_name: 'Juan Dela Cruz', country: 'Philippines', address: '123 Main St' });

    render(<AffidavitStatus npub={NPUB} />);

    await userEvent.click(await screen.findByRole('button', { name: 'Submit Affidavit' }));

    expect(await screen.findByText('MOCK_ID_VERIFICATION')).toBeInTheDocument();
    await waitFor(() => {
      expect(useAffidavitState.getState().formData.npub).toBe(NPUB);
      expect(useAffidavitState.getState().formData.fullName).toBe('Juan Dela Cruz');
      expect(useAffidavitState.getState().formData.country).toBe('Philippines');
      expect(useAffidavitState.getState().formData.address).toBe('123 Main St');
    });
  });

  it('degrades to blank prefill fields (not an error) when Nostr metadata has no country/address, e.g. a pre-existing account', async () => {
    mockedListSubmissions.mockResolvedValue([]);
    mockedFetchMetadata.mockResolvedValue({ display_name: 'Juan Dela Cruz' });

    render(<AffidavitStatus npub={NPUB} />);

    await userEvent.click(await screen.findByRole('button', { name: 'Submit Affidavit' }));

    expect(await screen.findByText('MOCK_ID_VERIFICATION')).toBeInTheDocument();
    await waitFor(() => {
      expect(useAffidavitState.getState().formData.fullName).toBe('Juan Dela Cruz');
      expect(useAffidavitState.getState().formData.country).toBe('');
      expect(useAffidavitState.getState().formData.address).toBe('');
    });
  });

  it('degrades to blank prefill fields when fetchMetadata itself fails (e.g. no relay reachable)', async () => {
    mockedListSubmissions.mockResolvedValue([]);
    mockedFetchMetadata.mockRejectedValue(new Error('relay unreachable'));

    render(<AffidavitStatus npub={NPUB} />);

    await userEvent.click(await screen.findByRole('button', { name: 'Submit Affidavit' }));

    expect(await screen.findByText('MOCK_ID_VERIFICATION')).toBeInTheDocument();
  });

  it('launches the same flow from "Replace" when a submission already exists', async () => {
    mockedListSubmissions.mockResolvedValue([
      {
        id: 1, affidavit_key: 'data:image/jpeg;base64,AFF', id_card_key: 'data:image/jpeg;base64,IDCARD',
        full_name: 'Juan Dela Cruz', country: 'Philippines', address: '123 Main St',
        lawyer_registry_website: 'https://myibp.ph', status: 'approved', created_at: '2026-01-01T00:00:00Z',
      },
    ]);
    mockedFetchMetadata.mockResolvedValue({ display_name: 'Juan Dela Cruz' });

    render(<AffidavitStatus npub={NPUB} />);

    await userEvent.click(await screen.findByRole('button', { name: /Replace ID Photo/ }));

    expect(await screen.findByText('MOCK_ID_VERIFICATION')).toBeInTheDocument();
  });

  it('steps through id -> generate -> face -> screening, passing npub and isExisting=false to the face step', async () => {
    mockedListSubmissions.mockResolvedValue([]);
    mockedFetchMetadata.mockResolvedValue({});

    render(<AffidavitStatus npub={NPUB} />);

    await userEvent.click(await screen.findByRole('button', { name: 'Submit Affidavit' }));
    await userEvent.click(await screen.findByText('mock-id-next'));

    expect(await screen.findByText('MOCK_AFFIDAVIT_GENERATION mode=submit')).toBeInTheDocument();
    await userEvent.click(screen.getByText('mock-generate-next'));

    expect(await screen.findByText(`MOCK_FACE_VERIFICATION npub=${NPUB} isExisting=false`)).toBeInTheDocument();
    await userEvent.click(screen.getByText('mock-face-complete'));

    expect(await screen.findByText('MOCK_AFFIDAVIT_SCREENING')).toBeInTheDocument();
  });

  it('resumes mid-flow after the tab is unmounted and remounted', async () => {
    // Profile.tsx renders tab panels with a bare `&&`, so visiting another tab
    // unmounts this component entirely. The wizard position therefore lives in the
    // store, not local state — otherwise a lawyer who stepped away came back to the
    // status card with no way to finish, which is what made a failed liveness attempt
    // look like a completed submission.
    mockedListSubmissions.mockResolvedValue([]);
    mockedFetchMetadata.mockResolvedValue({});

    const { unmount } = render(<AffidavitStatus npub={NPUB} />);

    await userEvent.click(await screen.findByRole('button', { name: 'Submit Affidavit' }));
    await userEvent.click(await screen.findByText('mock-id-next'));
    expect(await screen.findByText('MOCK_AFFIDAVIT_GENERATION mode=submit')).toBeInTheDocument();

    unmount();
    render(<AffidavitStatus npub={NPUB} />);

    expect(await screen.findByText('MOCK_AFFIDAVIT_GENERATION mode=submit')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Submit Affidavit' })).not.toBeInTheDocument();
  });

  it('the "Generate Affidavit" entry point skips ID verification entirely and finishes without screening/face', async () => {
    mockedListSubmissions.mockResolvedValue([]);
    mockedFetchMetadata.mockResolvedValue({});

    render(<AffidavitStatus npub={NPUB} />);

    await userEvent.click(await screen.findByRole('button', { name: 'Generate Affidavit' }));

    // Generate-only mode never runs face verification, so it has no use for a
    // face-match reference photo — goes straight to the generate step, no ID
    // verification screen at all.
    expect(await screen.findByText('MOCK_AFFIDAVIT_GENERATION mode=generate-only')).toBeInTheDocument();
    expect(screen.queryByText('MOCK_ID_VERIFICATION')).not.toBeInTheDocument();
    await userEvent.click(screen.getByText('mock-generate-finish'));

    // Closes the flow and returns to the status view — no screening or face step.
    expect(await screen.findByText(/haven't submitted an Affidavit of Lawyer yet/)).toBeInTheDocument();
    expect(screen.queryByText('MOCK_AFFIDAVIT_SCREENING')).not.toBeInTheDocument();
    expect(screen.queryByText(/MOCK_FACE_VERIFICATION/)).not.toBeInTheDocument();
  });

  it('"Previous" on the Generate-only flow closes the flow instead of navigating to a nonexistent ID step', async () => {
    mockedListSubmissions.mockResolvedValue([]);
    mockedFetchMetadata.mockResolvedValue({});

    render(<AffidavitStatus npub={NPUB} />);

    await userEvent.click(await screen.findByRole('button', { name: 'Generate Affidavit' }));
    await screen.findByText('MOCK_AFFIDAVIT_GENERATION mode=generate-only');
    await userEvent.click(screen.getByText('mock-generate-prev'));

    expect(await screen.findByRole('button', { name: 'Generate Affidavit' })).toBeInTheDocument();
    expect(screen.queryByText('MOCK_AFFIDAVIT_GENERATION mode=generate-only')).not.toBeInTheDocument();
  });

  it('closes the flow and re-fetches submissions when the screening step completes', async () => {
    mockedListSubmissions
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          id: 2, affidavit_key: 'data:image/jpeg;base64,NEW', id_card_key: 'data:image/jpeg;base64,NEWID',
          full_name: 'Juan Dela Cruz', country: 'Philippines', address: '123 Main St',
          lawyer_registry_website: 'https://myibp.ph', status: 'pending', created_at: '2026-02-01T00:00:00Z',
        },
      ]);
    mockedFetchMetadata.mockResolvedValue({});

    render(<AffidavitStatus npub={NPUB} />);

    await userEvent.click(await screen.findByRole('button', { name: 'Submit Affidavit' }));
    await userEvent.click(await screen.findByText('mock-id-next'));
    await userEvent.click(await screen.findByText('mock-generate-next'));
    await userEvent.click(await screen.findByText('mock-face-complete'));
    await userEvent.click(await screen.findByText('mock-screening-next'));

    expect(await screen.findByText('Pending review')).toBeInTheDocument();
    expect(mockedListSubmissions).toHaveBeenCalledTimes(2);
  });

  describe('bar registry website', () => {
    beforeEach(() => {
      mockedListSubmissions.mockResolvedValue([]);
    });

    it('loads and displays the existing registry website from Nostr metadata', async () => {
      mockedFetchMetadata.mockResolvedValue({ registryWebsite: 'https://www.myibp.ph' });

      render(<AffidavitStatus npub={NPUB} />);

      expect(await screen.findByDisplayValue('https://www.myibp.ph')).toBeInTheDocument();
    });

    it('leaves the field blank when no registry website is set yet', async () => {
      mockedFetchMetadata.mockResolvedValue({ display_name: 'Juan Dela Cruz' });

      render(<AffidavitStatus npub={NPUB} />);

      await waitFor(() => expect(mockedFetchMetadata).toHaveBeenCalled());
      expect(screen.getByPlaceholderText('https://www.myibp.ph')).toHaveValue('');
    });

    it('saves via publishMetadata (nsec), carrying forward the rest of the current metadata', async () => {
      localStorage.setItem('accountInfo', JSON.stringify({ pubkey: 'deadbeef', nsec: 'nsec1fake', signerType: 'nsec' }));
      mockedFetchMetadata.mockResolvedValue({
        display_name: 'Juan Dela Cruz', about: 'A lawyer', lud16: 'juan@wallet.example',
        picture: 'https://pic', banner: 'https://banner', address: '123 Main St',
        geohash: 'abc123', country: 'Philippines',
      });

      render(<AffidavitStatus npub={NPUB} />);

      const input = await screen.findByPlaceholderText('https://www.myibp.ph');
      await userEvent.clear(input);
      await userEvent.type(input, 'https://www.myibp.ph');
      await userEvent.click(screen.getByRole('button', { name: 'Save' }));

      await waitFor(() =>
        expect(mockedPublishMetadata).toHaveBeenCalledWith('nsec1fake', {
          displayName: 'Juan Dela Cruz',
          bio: 'A lawyer',
          lnUrl: 'juan@wallet.example',
          profilePicture: 'https://pic',
          banner: 'https://banner',
          address: '123 Main St',
          geohash: 'abc123',
          label: undefined,
          country: 'Philippines',
          registryWebsite: 'https://www.myibp.ph',
        })
      );
      expect(mockedPublishMetadataExtension).not.toHaveBeenCalled();
    });

    it('saves via publishMetadataExtension for a NIP-07 extension account', async () => {
      localStorage.setItem('accountInfo', JSON.stringify({ pubkey: 'deadbeef', signerType: 'nip-07' }));
      mockedFetchMetadata.mockResolvedValue({ display_name: 'Juan Dela Cruz' });

      render(<AffidavitStatus npub={NPUB} />);

      const input = await screen.findByPlaceholderText('https://www.myibp.ph');
      await userEvent.type(input, 'https://www.myibp.ph');
      await userEvent.click(screen.getByRole('button', { name: 'Save' }));

      await waitFor(() =>
        expect(mockedPublishMetadataExtension).toHaveBeenCalledWith(
          expect.objectContaining({ displayName: 'Juan Dela Cruz', registryWebsite: 'https://www.myibp.ph' })
        )
      );
      expect(mockedPublishMetadata).not.toHaveBeenCalled();
    });

    it('shows an error alert if saving fails', async () => {
      localStorage.setItem('accountInfo', JSON.stringify({ pubkey: 'deadbeef', nsec: 'nsec1fake', signerType: 'nsec' }));
      mockedFetchMetadata.mockResolvedValue({ display_name: 'Juan Dela Cruz' });
      mockedPublishMetadata.mockRejectedValue(new Error('relay unreachable'));

      render(<AffidavitStatus npub={NPUB} />);

      const input = await screen.findByPlaceholderText('https://www.myibp.ph');
      await userEvent.type(input, 'https://www.myibp.ph');
      await userEvent.click(screen.getByRole('button', { name: 'Save' }));

      await waitFor(() => expect(mockedPublishMetadata).toHaveBeenCalled());
      // handleSaveRegistry's finally clause should always re-enable the button.
      expect(screen.getByRole('button', { name: 'Save' })).not.toBeDisabled();
    });
  });

  describe('resets state immediately when npub changes', () => {
    it('clears the previous account\'s registry website and submission before the new fetch resolves', async () => {
      const OTHER_NPUB = 'npub1anotherlawyer';

      mockedListSubmissions.mockResolvedValueOnce([
        {
          id: 1, affidavit_key: 'data:image/jpeg;base64,OLD', id_card_key: 'data:image/jpeg;base64,OLDID',
          full_name: 'Juan Dela Cruz', country: 'Philippines', address: '123 Main St',
          lawyer_registry_website: 'https://myibp.ph', status: 'approved', created_at: '2026-01-01T00:00:00Z',
        },
      ]);
      mockedGetApprovalStatus.mockResolvedValueOnce({ approval_status: 'approved', rejection_feedback: null });
      mockedFetchMetadata.mockResolvedValueOnce({ registryWebsite: 'https://old-registry.ph' });

      const { rerender } = render(<AffidavitStatus npub={NPUB} />);

      expect(await screen.findByDisplayValue('https://old-registry.ph')).toBeInTheDocument();
      expect(await screen.findByText('Approved')).toBeInTheDocument();

      // Second npub's fetches are left pending deliberately, so we can assert on
      // the state in between "npub changed" and "new fetch resolved".
      let resolveSubmissions: (v: unknown[]) => void = () => {};
      let resolveMetadata: (v: unknown) => void = () => {};
      mockedListSubmissions.mockReturnValueOnce(new Promise((resolve) => { resolveSubmissions = resolve; }));
      mockedFetchMetadata.mockReturnValueOnce(new Promise((resolve) => { resolveMetadata = resolve; }));

      rerender(<AffidavitStatus npub={OTHER_NPUB} />);

      // Old values must be gone immediately, not just "eventually" once the new
      // fetch happens to succeed.
      expect(screen.queryByDisplayValue('https://old-registry.ph')).not.toBeInTheDocument();
      expect(screen.queryByText('Approved')).not.toBeInTheDocument();

      resolveSubmissions([]);
      resolveMetadata({});
      await waitFor(() => expect(screen.queryByRole('progressbar')).not.toBeInTheDocument());
    });
  });
});

describe('MAX_AFFIDAVIT_ATTEMPTS parity', () => {
  it('matches the server-side MAX_AFFIDAVIT_ATTEMPTS constant in affidavit_screening.rs', () => {
    const rustSourcePath = path.resolve(
      __dirname,
      '../../../src-rust/src/components/api/affidavit_screening.rs'
    );
    const rustSource = fs.readFileSync(rustSourcePath, 'utf8');
    const match = /const MAX_AFFIDAVIT_ATTEMPTS: i64 = (\d+);/.exec(rustSource);

    expect(match).not.toBeNull();
    expect(MAX_AFFIDAVIT_ATTEMPTS).toBe(Number(match?.[1]));
  });
});
