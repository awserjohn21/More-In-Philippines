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

// This step now uploads the scan/ID and creates the affidavit submission itself,
// once the face match passes — both used to happen earlier, right after liveness.
const mockedCreateAffidavitSubmission = jest.fn();
const mockedUploadAffidavitFile = jest.fn();
jest.mock('../../components/Screening/affidavitApi', () => ({
  createAffidavitSubmission: (...args: unknown[]) => mockedCreateAffidavitSubmission(...args),
  uploadAffidavitFile: (...args: unknown[]) => mockedUploadAffidavitFile(...args),
}));

// Reconstructs the scan/ID File objects from their data-URL strings — jsdom has no
// real fetch, so this stands in for "fetch a data: URL and get its bytes back".
global.fetch = jest.fn(() =>
  Promise.resolve({ blob: () => Promise.resolve(new Blob(['x'], { type: 'image/jpeg' })) })
) as unknown as typeof fetch;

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
        npub: 'npub1testlawyer', submissionId: null, fullName: 'Juan Dela Cruz',
        country: 'Japan', address: 'Somewhere', idCardImage: '',
        lawyerRegistryWebsite: '', verifiedRegistryUrl: '', generatedPdfBlob: null,
        // Left over as data URLs from the upload phase — actually uploaded here,
        // for the first time, once the face match below passes.
        uploadedAffidavit: 'data:image/jpeg;base64,SCAN',
        affidavitKey: '', idCardKey: '',
      },
      flow: { open: false, step: 'id', mode: 'submit' },
    });
    mockedVerifyFaces.mockReset();
    mockedAxiosPost.mockReset().mockResolvedValue({ data: {} });
    mockedApiPost.mockReset().mockResolvedValue({ data: {} });
    mockedCreateAffidavitSubmission.mockReset().mockResolvedValue({ id: 42 });
    mockedUploadAffidavitFile.mockReset().mockResolvedValue('mock-storage-key');
    mockedPublishBadge.mockReset();
    localStorage.clear();
  });

  it('creates the submission, with the selfie and match distance, once the face matches', async () => {
    useIdState.setState({ formData: { id: 'data:image/jpeg;base64,ID', liveCheckPhoto: 'data:image/jpeg;base64,LIVE' } });
    mockedVerifyFaces.mockResolvedValue(0.2);

    renderStep({ onComplete: jest.fn() });

    // Both documents are uploaded here, for the first time, since the face
    // match just passed — never earlier in the flow.
    await waitFor(() => expect(mockedUploadAffidavitFile).toHaveBeenCalledWith(expect.any(File)));
    expect(mockedUploadAffidavitFile).toHaveBeenCalledWith(expect.any(File), 'idCard');

    await waitFor(() => expect(mockedCreateAffidavitSubmission).toHaveBeenCalled());
    expect(mockedCreateAffidavitSubmission).toHaveBeenCalledWith(
      expect.objectContaining({
        npub: 'npub1testlawyer',
        affidavit_key: 'mock-storage-key',
        id_card_key: 'mock-storage-key',
        selfie_key: 'data:image/jpeg;base64,LIVE',
        face_match_distance: 0.2,
      })
    );
    // The screening step polls this id, so it has to land in the store.
    await waitFor(() => expect(useAffidavitState.getState().formData.submissionId).toBe(42));
  });

  it('creates nothing at all when the face does not match', async () => {
    useIdState.setState({ formData: { id: 'data:image/jpeg;base64,ID', liveCheckPhoto: 'data:image/jpeg;base64,LIVE' } });
    mockedVerifyFaces.mockResolvedValue(0.9);

    renderStep({ onComplete: jest.fn() });

    // A failed identity check must leave no trace at all: no GCS upload, and no row
    // (creating one used to start AI screening and consume one of the three
    // allowed attempts).
    expect(await screen.findByText('Face Authentication Failed')).toBeInTheDocument();
    expect(mockedUploadAffidavitFile).not.toHaveBeenCalled();
    expect(mockedCreateAffidavitSubmission).not.toHaveBeenCalled();
    expect(useAffidavitState.getState().formData.submissionId).toBeNull();
  });

  it('surfaces a retry, and stores no id, when creating the submission fails', async () => {
    useIdState.setState({ formData: { id: 'data:image/jpeg;base64,ID', liveCheckPhoto: 'data:image/jpeg;base64,LIVE' } });
    mockedVerifyFaces.mockResolvedValue(0.2);
    mockedCreateAffidavitSubmission.mockRejectedValue(new Error('network error'));

    renderStep({ onComplete: jest.fn() });

    // The verdict stands on its own — a persistence failure must not turn a passing
    // match into a rejection — but without an id the screening step has nothing to
    // poll, so the failure has to be visible and retryable.
    expect(await screen.findByText('Identity Verified')).toBeInTheDocument();
    expect(await screen.findByText('network error')).toBeInTheDocument();
    expect(useAffidavitState.getState().formData.submissionId).toBeNull();

    mockedCreateAffidavitSubmission.mockResolvedValue({ id: 7 });
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(useAffidavitState.getState().formData.submissionId).toBe(7));
  });

  it('shows the "missing photo" screen when either photo is absent from state', async () => {
    renderStep();
    expect(await screen.findByText('Missing a Photo to Compare')).toBeInTheDocument();
    expect(mockedVerifyFaces).not.toHaveBeenCalled();
  });

  it('shows the "missing photo" screen when the affidavit scan is absent, even with both photos present', async () => {
    // Regression: uploadedAffidavit defaults to "" in useAffidavitState, and unlike
    // formData.id/liveCheckPhoto it used to have no guard here at all. fetch("") does
    // not reject -- submitAffidavit would have uploaded this app's own HTML as
    // affidavit_scan.jpg and burned one of the three allowed attempts.
    useIdState.setState({ formData: { id: 'data:image/jpeg;base64,REF', liveCheckPhoto: 'data:image/jpeg;base64,LIVE' } });
    useAffidavitState.setState((s) => ({ formData: { ...s.formData, uploadedAffidavit: '' } }));

    renderStep();

    expect(await screen.findByText('Missing a Photo to Compare')).toBeInTheDocument();
    expect(mockedVerifyFaces).not.toHaveBeenCalled();
    expect(global.fetch).not.toHaveBeenCalled();
    expect(mockedUploadAffidavitFile).not.toHaveBeenCalled();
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
