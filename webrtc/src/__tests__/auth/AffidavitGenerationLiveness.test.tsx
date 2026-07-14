import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';

import AffidavitGeneration from '../../components/Admin/Auth/signup/affidavitGeneration';
import { useAffidavitState, useIdState } from '../../components/States/AuthStates';

// jsdom doesn't implement createObjectURL — generatePdf() calls it to preview the blob.
if (!URL.createObjectURL) {
  URL.createObjectURL = jest.fn(() => 'blob:mock-url');
}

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

// jspdf ships an ESM-only build Jest's transform can't parse; this suite generates a
// PDF along the way to reach the liveness phase but never inspects its contents.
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

// The liveness challenge itself (model loading, camera, look-around prompts) is
// livenessChallenge.ts's own concern — mocked here to already have a captured photo,
// so these tests focus purely on what affidavitGeneration.tsx does with it: persist
// it and advance to the upload phase, matching the wiring added when the liveness
// challenge moved here from account creation.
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
    friendlyChallengeText: () => '',
    start: jest.fn(),
    reset: jest.fn(),
  };
}

async function fillFormAndReachPreview() {
  await userEvent.type(screen.getByLabelText('Address'), '123 Main St');
  await userEvent.type(screen.getByLabelText('Lawyer Registry Website'), 'https://www.myibp.ph');

  const file = new File(['id-card-bytes'], 'id.jpg', { type: 'image/jpeg' });
  const input = document.getElementById('id-card-upload') as HTMLInputElement;
  await userEvent.upload(input, file);
  await screen.findByText('Click to replace');

  await userEvent.click(screen.getByRole('button', { name: 'Generate Affidavit PDF' }));
  await screen.findByText('Affidavit Generated', {}, { timeout: 4000 });

  await userEvent.click(screen.getByRole('button', { name: 'I have my signed, notarized document' }));
}

describe('AffidavitGeneration — liveness phase (moved here from account creation)', () => {
  beforeEach(() => {
    useAffidavitState.setState({
      formData: {
        npub: 'npub1testlawyer', submissionId: null, firstName: 'Juan', middleInitial: '', lastName: 'Dela Cruz',
        country: 'Japan', address: '', idCardImage: '', lawyerRegistryWebsite: '',
        generatedPdfBlob: null, uploadedAffidavit: '',
      },
    });
    useIdState.setState({ formData: { id: '', liveCheckPhoto: '' } });
    mockedApiPost.mockReset().mockResolvedValue({ data: {} });
    mockLiveness();
  });

  it('shows the liveness "ready" screen right after leaving the preview phase', async () => {
    render(
      <MemoryRouter>
        <AffidavitGeneration onNext={jest.fn()} onPrev={jest.fn()} />
      </MemoryRouter>
    );

    await fillFormAndReachPreview();

    expect(await screen.findByText("I'm Ready — Start Verification")).toBeInTheDocument();
  });

  it('persists the captured live-check photo and advances to the upload phase', async () => {
    mockLiveness({ phase: 'active', image: 'data:image/jpeg;base64,LIVEPHOTO' });

    render(
      <MemoryRouter>
        <AffidavitGeneration onNext={jest.fn()} onPrev={jest.fn()} />
      </MemoryRouter>
    );

    await fillFormAndReachPreview();

    await waitFor(() => expect(useIdState.getState().formData.liveCheckPhoto).toBe('data:image/jpeg;base64,LIVEPHOTO'));
    expect(mockedApiPost).toHaveBeenCalledWith(
      'http://localhost:6969/api/signup',
      expect.objectContaining({ npub: 'npub1testlawyer', live_check_photo: 'data:image/jpeg;base64,LIVEPHOTO' })
    );
    expect(await screen.findByText('Affidavit Scan')).toBeInTheDocument();
  });

  it('still advances to upload, with a warning, if persisting the live-check photo fails', async () => {
    mockLiveness({ phase: 'active', image: 'data:image/jpeg;base64,LIVEPHOTO' });
    mockedApiPost.mockRejectedValue(new Error('network error'));

    render(
      <MemoryRouter>
        <AffidavitGeneration onNext={jest.fn()} onPrev={jest.fn()} />
      </MemoryRouter>
    );

    await fillFormAndReachPreview();

    expect(await screen.findByText('Affidavit Scan')).toBeInTheDocument();
    // liveCheckPhoto is still set in client state even though the server-side save failed —
    // Step 4's face-match only needs the client copy for this same session.
    expect(useIdState.getState().formData.liveCheckPhoto).toBe('data:image/jpeg;base64,LIVEPHOTO');
  });
});
