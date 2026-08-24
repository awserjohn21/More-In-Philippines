import { render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';

import AffidavitGeneration from '../../components/Admin/Auth/signup/affidavitGeneration';
import { useAffidavitState, useIdState } from '../../components/States/AuthStates';

jest.mock('../../components/Utils/apiClient', () => ({
  __esModule: true,
  default: { post: jest.fn() },
  extractApiError: jest.fn((err: unknown) => (err instanceof Error ? err.message : 'An unexpected error occurred.')),
}));

jest.mock('axios', () => ({
  __esModule: true,
  default: { post: jest.fn().mockResolvedValue({ data: {} }) },
}));

jest.mock('../../config/api', () => ({
  API_URL: 'http://localhost:6969',
}), { virtual: true });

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

jest.mock('../../components/Utils/imageUtils', () => ({
  compressImage: jest.fn((input: string) => Promise.resolve(input)),
  IMAGE_LIMITS: {
    affidavit: { maxInputMB: 20, maxWidthPx: 1920, quality: 0.88 },
    idCard: { maxInputMB: 10, maxWidthPx: 1200, quality: 0.85 },
    selfie: { maxInputMB: 10, maxWidthPx: 640, quality: 0.82 },
    profilePic: { maxInputMB: 10, maxWidthPx: 400, quality: 0.85 },
  },
}));

jest.mock('../../components/Utils/livenessChallenge', () => ({
  useLivenessChallenge: () => ({
    videoRef: { current: null },
    phase: 'ready',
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
  }),
  cameraErrorMessages: {},
}));

if (!URL.createObjectURL) {
  URL.createObjectURL = jest.fn(() => 'blob:mock-url');
}

async function uploadIdCard() {
  const file = new File(['id-card-bytes'], 'id.jpg', { type: 'image/jpeg' });
  const input = document.getElementById('id-card-upload') as HTMLInputElement;
  await userEvent.upload(input, file);
  await waitFor(() => expect(input.files?.[0]).toBe(file));
}

describe('AffidavitGeneration — ID upload vs. IBP reference photo (regression for the overwrite fix)', () => {
  beforeEach(() => {
    useAffidavitState.setState({
      formData: {
        npub: 'npub1testlawyer', submissionId: null, fullName: 'Juan Dela Cruz', country: 'Philippines',
        address: '123 Main St', idCardImage: '', lawyerRegistryWebsite: 'https://myibp.ph',
        verifiedRegistryUrl: '', generatedPdfBlob: null, uploadedAffidavit: '',
        affidavitKey: '', idCardKey: '',
      },
      flow: { open: false, step: 'id', mode: 'submit' },
    });
  });

  it('preserves an IBP-verified reference photo already in state when the ID card is uploaded here', async () => {
    useIdState.setState({ formData: { id: 'data:image/jpeg;base64,IBP_PHOTO', liveCheckPhoto: '' } });

    render(
      <MemoryRouter>
        <AffidavitGeneration mode="generate-only" onNext={jest.fn()} onPrev={jest.fn()} />
      </MemoryRouter>
    );

    await uploadIdCard();

    // The image embedded in the PDF is still set from this upload...
    expect(useAffidavitState.getState().formData.idCardImage).toContain('data:image/jpeg;base64,');
    // ...but the face-match reference photo is untouched, since IBP already supplied one.
    expect(useIdState.getState().formData.id).toBe('data:image/jpeg;base64,IBP_PHOTO');
  });

  it('still sets the reference photo from this upload when none was set by a prior IBP step', async () => {
    useIdState.setState({ formData: { id: '', liveCheckPhoto: '' } });

    render(
      <MemoryRouter>
        <AffidavitGeneration mode="generate-only" onNext={jest.fn()} onPrev={jest.fn()} />
      </MemoryRouter>
    );

    await uploadIdCard();

    expect(useAffidavitState.getState().formData.idCardImage).toContain('data:image/jpeg;base64,');
    expect(useIdState.getState().formData.id).toContain('data:image/jpeg;base64,');
  });
});
