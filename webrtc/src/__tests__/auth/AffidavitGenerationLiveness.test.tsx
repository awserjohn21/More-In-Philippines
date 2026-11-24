import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';

import AffidavitGeneration from '../../components/Admin/Auth/signup/affidavitGeneration';
import { useAffidavitState, useIdState } from '../../components/States/AuthStates';
import { uploadAffidavitFile, createAffidavitSubmission } from '../../components/Screening/affidavitApi';
import type { FlashStepColor } from '../../components/Utils/livenessFlash';

// jsdom doesn't implement createObjectURL — generatePdf() calls it to preview the blob.
if (!URL.createObjectURL) {
  URL.createObjectURL = jest.fn(() => 'blob:mock-url');
}

// The real signer needs nostr-tools and a challenge from the server; what matters here is that
// the live-check photo post carries the lawyer's own proof.
const FAKE_PROOF = { npub: 'npub1testlawyer', signature: 'sig', event: { content: 'challenge' } };
const mockSignChallenge = jest.fn();
const mockSignerForKey = jest.fn();
jest.mock('../../components/Utils/nostrLogin', () => ({
  signChallenge: (...args: unknown[]) => mockSignChallenge(...args),
  signerForKey: (...args: unknown[]) => mockSignerForKey(...args),
}));

const mockedApiPost = jest.fn();
jest.mock('../../components/Utils/apiClient', () => ({
  __esModule: true,
  default: { post: jest.fn() },
  extractApiError: jest.fn((err: unknown) => (err instanceof Error ? err.message : 'An unexpected error occurred.')),
}));

jest.mock('axios', () => ({
  __esModule: true,
  default: { post: (...args: unknown[]) => mockedApiPost(...args) },
}));

jest.mock('../../config/api', () => ({
  API_URL: 'http://localhost:6969',
}), { virtual: true });

// jspdf ships an ESM-only build Jest's transform can't parse; this suite never
// generates a PDF (submit mode skips straight to upload) but the module is
// still imported at the top of affidavitGeneration.tsx.
jest.mock('jspdf', () => ({
  jsPDF: jest.fn().mockImplementation(() => ({
    setFontSize: jest.fn(),
    setFont: jest.fn(),
    getTextWidth: jest.fn().mockReturnValue(10),
    text: jest.fn(),
    addImage: jest.fn(),
    splitTextToSize: jest.fn((text: string) => [text]),
    output: jest.fn().mockReturnValue(new Blob(['pdf'], { type: 'application/pdf' })),
  })),
}));

// compressImage decodes via a real Image element, which jsdom never actually loads —
// mocked here to resolve synchronously with the input untouched.
jest.mock('../../components/Utils/imageUtils', () => ({
  compressImage: jest.fn((input: string) => Promise.resolve(input)),
  IMAGE_LIMITS: {
    affidavit: { maxInputMB: 20, maxWidthPx: 1920, quality: 0.88 },
    idCard: { maxInputMB: 10, maxWidthPx: 1200, quality: 0.85 },
    selfie: { maxInputMB: 10, maxWidthPx: 640, quality: 0.82 },
    profilePic: { maxInputMB: 10, maxWidthPx: 400, quality: 0.85 },
  },
}));

// Real affidavitApi hits the backend — mocked here so submitting the upload
// phase (now the first phase reached, before liveness) resolves deterministically.
jest.mock('../../components/Screening/affidavitApi', () => ({
  uploadAffidavitFile: jest.fn(),
  createAffidavitSubmission: jest.fn(),
}));

// The liveness challenge itself (model loading, camera, look-around prompts) is
// livenessChallenge.ts's own concern — mocked here to already have a captured photo,
// so these tests focus purely on what affidavitGeneration.tsx does with it: persist
// it and hand off to the outer flow via onNext().
const mockUseLivenessChallenge = jest.fn();
jest.mock('../../components/Utils/livenessChallenge', () => ({
  useLivenessChallenge: () => mockUseLivenessChallenge(),
  cameraErrorMessages: {},
}));

type LivenessMock = ReturnType<typeof baseLivenessMock> & { phase: 'loading' | 'ready' | 'active' | 'retry' };

function mockLiveness(overrides: Partial<LivenessMock> = {}) {
  mockUseLivenessChallenge.mockReturnValue({ ...baseLivenessMock(), ...overrides });
}

function baseLivenessMock() {
  return {
    videoRef: { current: null },
    phase: 'ready' as 'loading' | 'ready' | 'active' | 'retry',
    currentChallenge: null,
    passedChallenges: [],
    isVerified: false,
    countdown: null,
    image: '',
    challengeFeedback: null,
    getReadyPhase: false,
    flashColor: null as FlashStepColor | null,
    consecutiveFailures: 0,
    retrying: false,
    friendlyChallengeText: () => '',
    start: jest.fn(),
    reset: jest.fn(),
  };
}

const mockedUploadAffidavitFile = uploadAffidavitFile as jest.Mock;
const mockedCreateAffidavitSubmission = createAffidavitSubmission as jest.Mock;

/** Picks a fake affidavit scan and submits it. This only validates the file
 * and advances to the liveness phase — it no longer uploads anything itself;
 * the actual GCS upload is deferred until the liveness challenge succeeds
 * (see the tests below that set `image` on the liveness mock). */
async function uploadScanAndSubmit() {
  const file = new File(['scan-bytes'], 'scan.jpg', { type: 'image/jpeg' });
  const input = document.getElementById('affidavit-upload') as HTMLInputElement;
  await userEvent.upload(input, file);
  await waitFor(() => expect(input.files?.[0]).toBe(file));

  await userEvent.click(screen.getByRole('button', { name: 'Submit for Screening' }));
  await waitFor(() => expect(screen.queryByText('Affidavit Scan')).not.toBeInTheDocument());
}

describe('AffidavitGeneration — liveness phase (upload deferred until liveness succeeds)', () => {
  beforeEach(() => {
    useAffidavitState.setState({
      formData: {
        npub: 'npub1testlawyer', submissionId: null, fullName: 'Juan Dela Cruz',
        country: 'Japan', address: '', idCardImage: '', lawyerRegistryWebsite: '',
        verifiedRegistryUrl: '', generatedPdfBlob: null, uploadedAffidavit: '',
        // Start empty: handleSubmit is what populates these, and the test below
        // asserts it does so instead of creating the submission itself.
        affidavitKey: '', idCardKey: '',
      },
      flow: { open: false, step: 'id', mode: 'submit' },
    });
    // The ID step (idVerification.tsx) already ran before this flow step and set
    // this — handleSubmit reads it to build the id_card_key upload.
    useIdState.setState({ formData: { id: 'data:image/jpeg;base64,IDPHOTO', liveCheckPhoto: '' } });
    mockedApiPost.mockReset().mockResolvedValue({ data: {} });
    mockSignerForKey.mockReset().mockResolvedValue({ npub: 'npub1testlawyer' });
    mockSignChallenge.mockReset().mockResolvedValue(FAKE_PROOF);
    mockedUploadAffidavitFile.mockReset().mockResolvedValue('mock-storage-key');
    mockedCreateAffidavitSubmission.mockReset().mockResolvedValue({ id: 42 });
    global.fetch = jest.fn().mockResolvedValue({
      blob: () => Promise.resolve(new Blob(['id-photo'], { type: 'image/jpeg' })),
    }) as unknown as typeof fetch;
    mockLiveness();
  });

  it('shows the affidavit-upload phase first, then reaches the liveness "ready" screen after submitting', async () => {
    render(
      <MemoryRouter>
        <AffidavitGeneration onNext={jest.fn()} onPrev={jest.fn()} />
      </MemoryRouter>
    );

    expect(screen.getByText('Affidavit Scan')).toBeInTheDocument();
    expect(screen.queryByText("I'm Ready — Start Verification")).not.toBeInTheDocument();

    await uploadScanAndSubmit();

    expect(await screen.findByText("I'm Ready — Start Verification")).toBeInTheDocument();

    // The scan/ID card are NOT uploaded yet at this point — only once the
    // liveness challenge actually succeeds (see the test below that mocks a
    // captured `image`). Uploading earlier meant a lawyer who never completed
    // or failed the liveness challenge still had documents land in GCS.
    expect(mockedUploadAffidavitFile).not.toHaveBeenCalled();

    // The submission is deliberately NOT created here any more. Creating it during
    // upload meant failing liveness left a real row behind that entered AI screening,
    // showed "being reviewed" on the Verification tab, and burned one of the three
    // allowed attempts. faceVerification creates it once the face match passes.
    expect(mockedCreateAffidavitSubmission).not.toHaveBeenCalled();
    // The keys stay empty until the liveness-triggered upload sets them.
    expect(useAffidavitState.getState().formData.affidavitKey).toBe('');
    expect(useAffidavitState.getState().formData.idCardKey).toBe('');
    expect(useAffidavitState.getState().formData.npub).toBe('npub1testlawyer');
  });

  it('re-enables Submit automatically when the scan preview survives a remount without a local File', async () => {
    // Simulates: pick a file, go Back to the ID step, then forward again — this
    // component remounts (local `uploadFile` resets to null) but the store's
    // preview survives. Without the fix, the preview alone made it look like a
    // file was still selected while Submit stayed disabled, forcing a re-pick
    // of a file that was already correctly chosen.
    useAffidavitState.setState((state) => ({
      formData: { ...state.formData, uploadedAffidavit: 'data:image/jpeg;base64,SCAN' },
    }));

    render(
      <MemoryRouter>
        <AffidavitGeneration onNext={jest.fn()} onPrev={jest.fn()} />
      </MemoryRouter>
    );

    const submitButton = screen.getByRole('button', { name: 'Submit for Screening' });
    await waitFor(() => expect(submitButton).toBeEnabled());

    await userEvent.click(submitButton);
    // Upload is deferred until liveness succeeds — reaching the liveness
    // "ready" screen (rather than staying stuck on "upload") is what proves
    // the restored file was accepted.
    expect(await screen.findByText("I'm Ready — Start Verification")).toBeInTheDocument();
    expect(mockedUploadAffidavitFile).not.toHaveBeenCalled();
  });

  it('the upload phase\'s Back button goes to the previous outer step, since it is the first phase now', async () => {
    const onPrev = jest.fn();
    render(
      <MemoryRouter>
        <AffidavitGeneration onNext={jest.fn()} onPrev={onPrev} />
      </MemoryRouter>
    );

    await userEvent.click(screen.getByRole('button', { name: 'Back' }));

    expect(onPrev).toHaveBeenCalled();
  });

  it('persists the captured live-check photo and hands off to the outer flow via onNext, without uploading anything', async () => {
    mockLiveness({ phase: 'active', image: 'data:image/jpeg;base64,LIVEPHOTO' });
    const onNext = jest.fn();

    render(
      <MemoryRouter>
        <AffidavitGeneration onNext={onNext} onPrev={jest.fn()} />
      </MemoryRouter>
    );

    await uploadScanAndSubmit();

    await waitFor(() => expect(useIdState.getState().formData.liveCheckPhoto).toBe('data:image/jpeg;base64,LIVEPHOTO'));
    expect(mockedApiPost).toHaveBeenCalledWith(
      'http://localhost:6969/api/signup',
      expect.objectContaining({
        npub: 'npub1testlawyer',
        live_check_photo: 'data:image/jpeg;base64,LIVEPHOTO',
        login: FAKE_PROOF,
      })
    );

    // The scan/ID-card upload no longer happens here at all — only once the
    // downstream face-match comparison (faceVerification.tsx) actually
    // passes, so a lawyer who fails that check leaves nothing in storage.
    await waitFor(() => expect(onNext).toHaveBeenCalled());
    expect(mockedUploadAffidavitFile).not.toHaveBeenCalled();
    expect(useAffidavitState.getState().formData.affidavitKey).toBe('');
    expect(useAffidavitState.getState().formData.idCardKey).toBe('');
  });

  it('shows a full-viewport flash overlay and generic status copy during the color-flash check', async () => {
    mockLiveness({ phase: 'active', isVerified: true, flashColor: 'red' });

    render(
      <MemoryRouter>
        <AffidavitGeneration onNext={jest.fn()} onPrev={jest.fn()} />
      </MemoryRouter>
    );

    await uploadScanAndSubmit();

    expect(await screen.findByText('Verifying…')).toBeInTheDocument();
    // No gesture-specific or color-naming copy should leak during the flash check.
    expect(screen.queryByText(/red|green|blue|white/i)).not.toBeInTheDocument();

    expect(screen.getByTestId('liveness-flash-overlay')).toBeInTheDocument();
  });

  it('still hands off via onNext, with a warning, if persisting the live-check photo fails', async () => {
    mockLiveness({ phase: 'active', image: 'data:image/jpeg;base64,LIVEPHOTO' });
    mockedApiPost.mockRejectedValue(new Error('network error'));
    const onNext = jest.fn();

    render(
      <MemoryRouter>
        <AffidavitGeneration onNext={onNext} onPrev={jest.fn()} />
      </MemoryRouter>
    );

    await uploadScanAndSubmit();

    await waitFor(() => expect(onNext).toHaveBeenCalled());
    // liveCheckPhoto is still set in client state even though the server-side save failed —
    // Step 4's face-match only needs the client copy for this same session.
    expect(useIdState.getState().formData.liveCheckPhoto).toBe('data:image/jpeg;base64,LIVEPHOTO');
  });
});
