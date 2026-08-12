import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';

import FaceVerification from '../../components/Admin/Auth/signup/faceVerification';
import { useIdState, useAffidavitState } from '../../components/States/AuthStates';

const mockedApiPost = jest.fn();
jest.mock('../../components/Utils/apiClient', () => ({
  __esModule: true,
  default: { patch: jest.fn(), post: (...args: unknown[]) => mockedApiPost(...args) },
  extractApiError: jest.fn((err: unknown) => (err instanceof Error ? err.message : 'An unexpected error occurred.')),
}));

const mockedAxiosPost = jest.fn();
jest.mock('axios', () => ({
  __esModule: true,
  default: { post: (...args: unknown[]) => mockedAxiosPost(...args) },
}));

jest.mock('../../config/api', () => ({
  API_URL: 'http://localhost:6969',
}), { virtual: true });

jest.mock('nostr-tools', () => ({
  nip19: {
    npubEncode: jest.fn((pubkeyHex: string) => `npub-from-${pubkeyHex}`),
  },
}));

const mockedPublishBadge = jest.fn();
jest.mock('../../components/Utils/NostrUtilsMan', () => ({
  publishBadge: (...args: unknown[]) => mockedPublishBadge(...args),
}));

jest.mock('../../components/Utils/AlertContext', () => ({
  showAlert: jest.fn(),
}));

// compressImage decodes via a real Image element, which jsdom never actually loads.
jest.mock('../../components/Utils/imageUtils', () => ({
  compressImage: jest.fn((input: string) => Promise.resolve(input)),
  IMAGE_LIMITS: {
    selfie: { maxInputMB: 10, maxWidthPx: 640, quality: 0.82 },
  },
}));

const mockedVerifyFaces = jest.fn();
jest.mock('../../components/Utils/FaceMatch', () => ({
  verifyFaces: (...args: unknown[]) => mockedVerifyFaces(...args),
}));

function renderStep(props: Partial<React.ComponentProps<typeof FaceVerification>> = {}) {
  return render(
    <MemoryRouter>
      <FaceVerification isExisting={false} {...props} />
    </MemoryRouter>
  );
}

describe('FaceVerification (Step3)', () => {
  beforeEach(() => {
    useIdState.setState({ formData: { id: '', liveCheckPhoto: '' } });
    useAffidavitState.setState({
      formData: {
        npub: '', submissionId: null, fullName: '', country: '', address: '',
        idCardImage: '', lawyerRegistryWebsite: '', generatedPdfBlob: null, uploadedAffidavit: '',
      },
    });
    mockedVerifyFaces.mockReset();
    mockedAxiosPost.mockReset().mockResolvedValue({ data: {} });
    mockedApiPost.mockReset().mockResolvedValue({ data: {} });
    mockedPublishBadge.mockReset();
    localStorage.clear();
  });

  it('shows the "missing photo" screen when either photo is absent from state', async () => {
    renderStep();
    expect(await screen.findByText('Missing a Photo to Compare')).toBeInTheDocument();
    expect(mockedVerifyFaces).not.toHaveBeenCalled();
  });

  it('shows the failure screen when the faces do not match, and Back calls onPrev', async () => {
    useIdState.setState({ formData: { id: 'data:image/jpeg;base64,REF', liveCheckPhoto: 'data:image/jpeg;base64,LIVE' } });
    mockedVerifyFaces.mockResolvedValue(0.9);
    const onPrev = jest.fn();

    renderStep({ onPrev });

    expect(await screen.findByText('Face Authentication Failed')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(onPrev).toHaveBeenCalled();
  });

  it('calls onComplete instead of the isExisting promotion branch when onComplete is provided', async () => {
    useIdState.setState({ formData: { id: 'data:image/jpeg;base64,REF', liveCheckPhoto: 'data:image/jpeg;base64,LIVE' } });
    mockedVerifyFaces.mockResolvedValue(0.1);
    const onComplete = jest.fn();

    renderStep({ isExisting: true, onComplete });

    await userEvent.click(await screen.findByRole('button', { name: 'Finished' }));

    expect(onComplete).toHaveBeenCalled();
    expect(mockedApiPost).not.toHaveBeenCalledWith('/api/user_promote');
    expect(mockedPublishBadge).not.toHaveBeenCalled();
  });

  it('calls /api/user_promote for the isExisting branch without publishing a badge client-side (regression: /admin/verification unchanged)', async () => {
    // /api/user_promote takes no body — the backend derives the npub from the
    // caller's authenticated JWT session (api client attaches the bearer token),
    // not from any client-supplied value, so there's nothing npub-related left
    // to assert on here beyond the call itself happening.
    useIdState.setState({ formData: { id: 'data:image/jpeg;base64,REF', liveCheckPhoto: 'data:image/jpeg;base64,LIVE' } });
    mockedVerifyFaces.mockResolvedValue(0.1);
    localStorage.setItem('accountInfo', JSON.stringify({ pubkey: 'deadbeef', seckey: 'nsec1fake' }));

    renderStep({ isExisting: true });

    await userEvent.click(await screen.findByRole('button', { name: 'Finished' }));

    await waitFor(() => expect(mockedApiPost).toHaveBeenCalledWith('/api/user_promote'));
    // This used to assert publishBadge WAS called. That was the pre-approval
    // client-side kind-10777 publish removed by the C2 security fix (2026-07-27):
    // badges are now issued server-side only, from the approve_lawyer chokepoint.
    // Asserting the old behaviour would be asserting the vulnerability.
    expect(mockedPublishBadge).not.toHaveBeenCalled();
  });

  it('shows the "submitted" screen when neither isExisting nor onComplete apply', async () => {
    useIdState.setState({ formData: { id: 'data:image/jpeg;base64,REF', liveCheckPhoto: 'data:image/jpeg;base64,LIVE' } });
    mockedVerifyFaces.mockResolvedValue(0.1);

    renderStep({ isExisting: false });

    await userEvent.click(await screen.findByRole('button', { name: 'Finished' }));

    expect(await screen.findByText('Application Submitted')).toBeInTheDocument();
  });
});
