import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import AffidavitStatus from '../../components/ProfileSettings/components/AffidavitStatus';
import { useAffidavitState, useIdState } from '../../components/States/AuthStates';
import { listAffidavitSubmissions } from '../../components/Screening/affidavitApi';
import { fetchMetadata } from '../../components/Utils/NostrUtilsGlobal';
import { SignupProps, SignupFaceProps } from '../../components/Props/SignupProps';

jest.mock('../../components/Screening/affidavitApi', () => ({
  listAffidavitSubmissions: jest.fn(),
}));

jest.mock('../../components/Utils/NostrUtilsGlobal', () => ({
  convertToHex: jest.fn((npub: string) => `hex-${npub}`),
  fetchMetadata: jest.fn(),
}));

// The three step components are covered by their own dedicated test files
// (IdVerification.test.tsx, AffidavitGenerationLiveness.test.tsx,
// FaceVerification.test.tsx) — mocked here as simple stand-ins so these tests
// focus purely on AffidavitStatus's own responsibility: launching the flow,
// wiring the right props into each step, and reacting to their callbacks.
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
  default: ({ onNext, onPrev }: SignupProps) => (
    <div>
      <span>MOCK_AFFIDAVIT_GENERATION</span>
      <button onClick={onNext}>mock-generate-next</button>
      <button onClick={onPrev}>mock-generate-prev</button>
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
const mockedFetchMetadata = fetchMetadata as jest.Mock;

const NPUB = 'npub1testlawyer';

describe('AffidavitStatus', () => {
  beforeEach(() => {
    useAffidavitState.setState({
      formData: {
        npub: '', submissionId: null, fullName: '', country: '', address: '',
        idCardImage: '', lawyerRegistryWebsite: '', generatedPdfBlob: null, uploadedAffidavit: '',
      },
    });
    useIdState.setState({ formData: { id: '', liveCheckPhoto: '' } });
    mockedListSubmissions.mockReset();
    mockedFetchMetadata.mockReset();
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
    expect(screen.getByRole('button', { name: /Generate \/ Upload Affidavit/ })).toBeInTheDocument();
  });

  it('shows the status card (chip, ID photo, download link) for an existing submission, and rejection feedback only when rejected', async () => {
    mockedListSubmissions.mockResolvedValue([
      {
        id: 1, lawyer_id: 5, affidavit_key: 'data:application/pdf;base64,AFF',
        id_card_key: 'data:image/jpeg;base64,IDCARD', full_name: 'Juan Dela Cruz',
        country: 'Philippines', address: '123 Main St', lawyer_registry_website: 'https://myibp.ph',
        status: 'rejected', reviewer_notes: 'Blurry ID photo', created_at: '2026-01-01T00:00:00Z',
      },
    ]);

    render(<AffidavitStatus npub={NPUB} />);

    expect(await screen.findByText('Rejected')).toBeInTheDocument();
    expect(screen.getByText('Blurry ID photo')).toBeInTheDocument();
    expect(screen.getByAltText('Lawyer ID card')).toHaveAttribute('src', 'data:image/jpeg;base64,IDCARD');
    expect(screen.getByRole('link', { name: /Download Affidavit/ })).toHaveAttribute(
      'href', 'data:application/pdf;base64,AFF'
    );
  });

  it('does not show a rejection alert for an approved submission', async () => {
    mockedListSubmissions.mockResolvedValue([
      {
        id: 1, affidavit_key: 'data:application/pdf;base64,AFF', id_card_key: 'data:image/jpeg;base64,IDCARD',
        full_name: 'Juan Dela Cruz', country: 'Philippines', address: '123 Main St',
        lawyer_registry_website: 'https://myibp.ph', status: 'approved', created_at: '2026-01-01T00:00:00Z',
      },
    ]);

    render(<AffidavitStatus npub={NPUB} />);

    expect(await screen.findByText('Approved')).toBeInTheDocument();
    expect(screen.queryByText(/reviewer/i)).not.toBeInTheDocument();
  });

  it('launches the flow from the CTA, prefilling name/country/address from Nostr metadata', async () => {
    mockedListSubmissions.mockResolvedValue([]);
    mockedFetchMetadata.mockResolvedValue({ display_name: 'Juan Dela Cruz', country: 'Philippines', address: '123 Main St' });

    render(<AffidavitStatus npub={NPUB} />);

    await userEvent.click(await screen.findByRole('button', { name: /Generate \/ Upload Affidavit/ }));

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

    await userEvent.click(await screen.findByRole('button', { name: /Generate \/ Upload Affidavit/ }));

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

    await userEvent.click(await screen.findByRole('button', { name: /Generate \/ Upload Affidavit/ }));

    expect(await screen.findByText('MOCK_ID_VERIFICATION')).toBeInTheDocument();
  });

  it('launches the same flow from "Replace" when a submission already exists', async () => {
    mockedListSubmissions.mockResolvedValue([
      {
        id: 1, affidavit_key: 'data:application/pdf;base64,AFF', id_card_key: 'data:image/jpeg;base64,IDCARD',
        full_name: 'Juan Dela Cruz', country: 'Philippines', address: '123 Main St',
        lawyer_registry_website: 'https://myibp.ph', status: 'approved', created_at: '2026-01-01T00:00:00Z',
      },
    ]);
    mockedFetchMetadata.mockResolvedValue({ display_name: 'Juan Dela Cruz' });

    render(<AffidavitStatus npub={NPUB} />);

    await userEvent.click(await screen.findByRole('button', { name: /Replace ID Photo/ }));

    expect(await screen.findByText('MOCK_ID_VERIFICATION')).toBeInTheDocument();
  });

  it('steps through id -> generate -> face, passing npub and isExisting=false to the face step', async () => {
    mockedListSubmissions.mockResolvedValue([]);
    mockedFetchMetadata.mockResolvedValue({});

    render(<AffidavitStatus npub={NPUB} />);

    await userEvent.click(await screen.findByRole('button', { name: /Generate \/ Upload Affidavit/ }));
    await userEvent.click(await screen.findByText('mock-id-next'));

    expect(await screen.findByText('MOCK_AFFIDAVIT_GENERATION')).toBeInTheDocument();
    await userEvent.click(screen.getByText('mock-generate-next'));

    expect(await screen.findByText(`MOCK_FACE_VERIFICATION npub=${NPUB} isExisting=false`)).toBeInTheDocument();
  });

  it('closes the flow and re-fetches submissions when the face step completes', async () => {
    mockedListSubmissions
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          id: 2, affidavit_key: 'data:application/pdf;base64,NEW', id_card_key: 'data:image/jpeg;base64,NEWID',
          full_name: 'Juan Dela Cruz', country: 'Philippines', address: '123 Main St',
          lawyer_registry_website: 'https://myibp.ph', status: 'pending', created_at: '2026-02-01T00:00:00Z',
        },
      ]);
    mockedFetchMetadata.mockResolvedValue({});

    render(<AffidavitStatus npub={NPUB} />);

    await userEvent.click(await screen.findByRole('button', { name: /Generate \/ Upload Affidavit/ }));
    await userEvent.click(await screen.findByText('mock-id-next'));
    await userEvent.click(await screen.findByText('mock-generate-next'));
    await userEvent.click(await screen.findByText('mock-face-complete'));

    expect(await screen.findByText('Pending review')).toBeInTheDocument();
    expect(mockedListSubmissions).toHaveBeenCalledTimes(2);
  });
});
