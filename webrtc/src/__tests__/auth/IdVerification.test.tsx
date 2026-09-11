import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import IdVerification from '../../components/Admin/Auth/signup/idVerification';
import api from '../../components/Utils/apiClient';
import { useIdState, useAffidavitState } from '../../components/States/AuthStates';
import { showAlert } from '../../components/Utils/AlertContext';
import { validateAndCompress } from '../../components/Utils/imageUtils';

// apiClient.ts transitively imports config/api.ts, which reads import.meta.env (Vite-only
// syntax Jest can't execute) — so this mock reimplements extractApiError's logic rather
// than requireActual-ing the real module.
jest.mock('../../components/Utils/apiClient', () => ({
  __esModule: true,
  default: {
    post: jest.fn(),
  },
  extractApiError: jest.fn((err: unknown) => (err instanceof Error ? err.message : 'An unexpected error occurred.')),
}));

jest.mock('../../components/Utils/AlertContext', () => ({
  showAlert: jest.fn(),
}));

// validateAndCompress decodes through a real Image element, and jsdom never fires its `load`
// — so the promise the upload handler awaits simply never settles, the component's local
// state is never set, and every test past the upload step sees an empty form. Same reason
// FaceVerification and the AffidavitGeneration suites stub this module. The returned value
// stands in for the compressed data URL.
jest.mock('../../components/Utils/imageUtils', () => ({
  __esModule: true,
  validateAndCompress: jest.fn(() => Promise.resolve('data:image/jpeg;base64,COMPRESSED')),
  IMAGE_LIMITS: {
    idCard: { maxInputMB: 10, maxWidthPx: 1200, quality: 0.85 },
  },
}));

const mockedApi = api as unknown as { post: jest.Mock };
const mockedShowAlert = showAlert as jest.Mock;
const mockedValidateAndCompress = validateAndCompress as jest.Mock;

/** Selects a fake file into the QR upload input and waits for the component to have taken it. */
async function uploadFakeQrPhoto() {
  const file = new File(['qr-bytes'], 'qr.jpg', { type: 'image/jpeg' });
  const input = document.getElementById('ibp_qr') as HTMLInputElement;
  await userEvent.upload(input, file);
  // Not `input.files`: the handler resets `event.target.value` in a `finally`, so that the
  // same file can be picked again after a failure. The observable effect of the upload is the
  // compression call it awaits.
  await waitFor(() => expect(mockedValidateAndCompress).toHaveBeenCalledWith(file, 'idCard'));
}

describe('IdVerification (IBP QR-scan step)', () => {
  beforeEach(() => {
    useIdState.setState({ formData: { id: '', liveCheckPhoto: '' } });
    // The QR-scan section only renders for Philippines lawyers — these tests
    // exercise that section, so default to PH here; the non-PH-only tests
    // below override this per-test.
    useAffidavitState.setState({
      formData: {
        npub: '', submissionId: null, fullName: '', country: 'Philippines', address: '',
        idCardImage: '', lawyerRegistryWebsite: '', verifiedRegistryUrl: '',
        generatedPdfBlob: null, uploadedAffidavit: '', affidavitKey: '', idCardKey: '',
      },
    });
    mockedApi.post.mockReset();
    mockedShowAlert.mockReset();
  });

  it('warns and does not call the API if submitted with no QR photo selected', async () => {
    const onNext = jest.fn();
    render(<IdVerification onNext={onNext} onPrev={jest.fn()} />);

    await userEvent.click(screen.getByRole('button', { name: 'Verify' }));

    expect(mockedShowAlert).toHaveBeenCalledWith(
      'Please take or upload a close-up photo of the QR code first',
      'warning'
    );
    expect(mockedApi.post).not.toHaveBeenCalled();
    expect(onNext).not.toHaveBeenCalled();
  });

  it('writes the IBP photo (not the QR photo) into formData.id and advances on a valid match', async () => {
    mockedApi.post.mockResolvedValue({
      data: { valid: true, name: 'Juan Dela Cruz', roll_number: '00000', photo_base64: 'data:image/jpeg;base64,IBP_PHOTO' },
    });
    const onNext = jest.fn();
    render(<IdVerification onNext={onNext} onPrev={jest.fn()} />);

    await uploadFakeQrPhoto();
    await userEvent.click(screen.getByRole('button', { name: 'Verify' }));

    await waitFor(() => expect(onNext).toHaveBeenCalled());
    expect(useIdState.getState().formData.id).toBe('data:image/jpeg;base64,IBP_PHOTO');
    expect(mockedShowAlert).toHaveBeenCalledWith('IBP ID verified', 'success');
  });

  it('advances but warns explicitly when the IBP record matched but no photo could be fetched', async () => {
    mockedApi.post.mockResolvedValue({
      data: { valid: true, name: 'Juan Dela Cruz', roll_number: '00000', photo_base64: null },
    });
    const onNext = jest.fn();
    render(<IdVerification onNext={onNext} onPrev={jest.fn()} />);

    await uploadFakeQrPhoto();
    await userEvent.click(screen.getByRole('button', { name: 'Verify' }));

    await waitFor(() => expect(onNext).toHaveBeenCalled());
    expect(mockedShowAlert).toHaveBeenCalledWith(
      'IBP record matched, but the reference photo could not be retrieved. Continuing with your uploaded ID card as the reference photo instead.',
      'warning'
    );
    expect(mockedShowAlert).not.toHaveBeenCalledWith('IBP ID verified', 'success');
    expect(useIdState.getState().formData.id).toBe('');
  });

  it('does not advance and leaves formData.id untouched when no matching IBP record is found', async () => {
    mockedApi.post.mockResolvedValue({ data: { valid: false } });
    const onNext = jest.fn();
    render(<IdVerification onNext={onNext} onPrev={jest.fn()} />);

    await uploadFakeQrPhoto();
    await userEvent.click(screen.getByRole('button', { name: 'Verify' }));

    await waitFor(() =>
      expect(mockedShowAlert).toHaveBeenCalledWith(
        'No matching IBP record found. You can continue and upload your ID card instead.',
        'warning'
      )
    );
    expect(onNext).not.toHaveBeenCalled();
    expect(useIdState.getState().formData.id).toBe('');
  });

  it('shows the extracted API error plus a self-upload hint, and leaves formData.id untouched, when the request errors (e.g. no QR found)', async () => {
    mockedApi.post.mockRejectedValue(new Error('QR decode error'));
    const onNext = jest.fn();
    render(<IdVerification onNext={onNext} onPrev={jest.fn()} />);

    await uploadFakeQrPhoto();
    await userEvent.click(screen.getByRole('button', { name: 'Verify' }));

    await waitFor(() =>
      expect(mockedShowAlert).toHaveBeenCalledWith(
        'QR decode error You can continue and upload your ID card instead.',
        'danger'
      )
    );
    expect(onNext).not.toHaveBeenCalled();
    expect(useIdState.getState().formData.id).toBe('');
  });

  it('uploading an ID card photo directly sets it as the reference photo and advances, without calling the API', async () => {
    const onNext = jest.fn();
    render(<IdVerification onNext={onNext} onPrev={jest.fn()} />);

    const file = new File(['id-card-bytes'], 'id.jpg', { type: 'image/jpeg' });
    const input = document.getElementById('id-card-self-upload') as HTMLInputElement;
    await userEvent.upload(input, file);

    await waitFor(() => expect(onNext).toHaveBeenCalled());
    expect(useIdState.getState().formData.id).toContain('data:image/jpeg;base64,');
    expect(mockedApi.post).not.toHaveBeenCalled();
  });

  describe('non-Philippines lawyers', () => {
    beforeEach(() => {
      useAffidavitState.setState({
        formData: {
          npub: '', submissionId: null, fullName: '', country: 'Japan', address: '',
          idCardImage: '', lawyerRegistryWebsite: '', verifiedRegistryUrl: '',
        generatedPdfBlob: null, uploadedAffidavit: '', affidavitKey: '', idCardKey: '',
        },
      });
    });

    it('hides the IBP QR-scan section entirely — IBP has no equivalent outside the Philippines', async () => {
      render(<IdVerification onNext={jest.fn()} onPrev={jest.fn()} />);

      expect(screen.queryByText('Scan Your IBP QR Code')).not.toBeInTheDocument();
      expect(document.getElementById('ibp_qr')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Verify' })).not.toBeInTheDocument();
    });

    it('uploading an ID card photo directly still sets it as the reference photo and advances', async () => {
      const onNext = jest.fn();
      render(<IdVerification onNext={onNext} onPrev={jest.fn()} />);

      const file = new File(['id-card-bytes'], 'id.jpg', { type: 'image/jpeg' });
      const input = document.getElementById('id-card-self-upload') as HTMLInputElement;
      await userEvent.upload(input, file);

      await waitFor(() => expect(onNext).toHaveBeenCalled());
      expect(useIdState.getState().formData.id).toContain('data:image/jpeg;base64,');
      expect(mockedApi.post).not.toHaveBeenCalled();
    });

    it('has its own working Previous button, since there is no QR form to attach one to', async () => {
      const onPrev = jest.fn();
      render(<IdVerification onNext={jest.fn()} onPrev={onPrev} />);

      await userEvent.click(screen.getByRole('button', { name: 'Previous' }));

      expect(onPrev).toHaveBeenCalled();
    });
  });
});
