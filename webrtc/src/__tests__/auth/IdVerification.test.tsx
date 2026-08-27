import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import IdVerification from '../../components/Admin/Auth/signup/idVerification';
import api from '../../components/Utils/apiClient';
import { useIdState, useAffidavitState } from '../../components/States/AuthStates';
import { showAlert } from '../../components/Utils/AlertContext';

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

// imageUtils' validateAndCompress relies on the browser Image/canvas APIs (draws the
// upload into a canvas to downscale/re-encode it) which jsdom doesn't implement — the
// real Image never fires onload in these tests, so the promise hangs forever. Mock it
// to resolve immediately with a fake compressed data URL, the same shape the real
// function returns.
jest.mock('../../components/Utils/imageUtils', () => ({
  validateAndCompress: jest.fn().mockResolvedValue('data:image/jpeg;base64,COMPRESSED'),
}));

const mockedApi = api as unknown as { post: jest.Mock };
const mockedShowAlert = showAlert as jest.Mock;

/** Selects a fake file into the QR upload input, exercising the same validate/compress path a real upload would. */
async function uploadFakeQrPhoto() {
  const file = new File(['qr-bytes'], 'qr.jpg', { type: 'image/jpeg' });
  const input = document.getElementById('ibp_qr') as HTMLInputElement;
  await userEvent.upload(input, file);
  // handleImageUpload resets input.value once validateAndCompress resolves, so by
  // then input.files is already cleared — wait for the QR preview it sets qrImage
  // state for instead, which is the actual signal the upload finished processing.
  await waitFor(() => expect(screen.getByAltText('QR code preview')).toBeInTheDocument());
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
