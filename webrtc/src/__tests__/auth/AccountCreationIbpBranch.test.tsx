import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';

import AccountCreation from '../../components/Admin/Auth/signup/accountCreation';
import { useAffidavitState } from '../../components/States/AuthStates';

jest.mock('../../components/Utils/apiClient', () => ({
  __esModule: true,
  default: {
    post: jest.fn(),
  },
  extractApiError: jest.fn((err: unknown) => (err instanceof Error ? err.message : 'An unexpected error occurred.')),
}));

// accountCreation.tsx imports API_URL directly (not just via apiClient), and
// config/api.ts reads import.meta.env — Vite-only syntax Jest's ts-jest transform
// can't parse — so it needs its own lightweight mock, same reasoning as apiClient above.
jest.mock('../../config/api', () => ({
  API_URL: 'http://localhost:6969',
}), { virtual: true });

// nostr-tools ships ESM-only; Jest's default transform ignores node_modules, so any
// direct import of it needs mocking, same pattern as AdminLogin.test.tsx. None of
// these tests reach handleSignup (they never click past the details/ibp_scan phases),
// so these never need real implementations.
jest.mock('nostr-tools', () => ({
  generateSecretKey: jest.fn(),
  getPublicKey: jest.fn(),
  nip19: {
    nsecEncode: jest.fn(),
    npubEncode: jest.fn(),
  },
}));

// Avoids pulling in NostrUtilsMan's own relay/pool dependencies, for the same reason.
jest.mock('../../components/Utils/NostrUtilsMan', () => ({
  publishBadge: jest.fn(),
  publishMetadata: jest.fn(),
}));

/** Selects a country from the MUI Autocomplete by visible label text. */
async function selectCountry(name: string) {
  const combobox = screen.getByRole('combobox', { name: 'Country' });
  await userEvent.click(combobox);
  await userEvent.clear(combobox);
  await userEvent.type(combobox, name);
  const option = await screen.findByRole('option', { name: new RegExp(name) });
  await userEvent.click(option);
}

/** Renders AccountCreation and advances past the intro screen to the details phase. */
async function renderAtDetails() {
  render(
    <MemoryRouter>
      <AccountCreation onNext={jest.fn()} />
    </MemoryRouter>
  );
  await userEvent.click(screen.getByRole('button', { name: "I'm ready — Start" }));
  await screen.findByText('Tell us about yourself');
}

describe('AccountCreation — IBP QR-scan branch', () => {
  beforeEach(() => {
    useAffidavitState.setState({
      formData: {
        npub: '', submissionId: null, firstName: '', middleInitial: '', lastName: '',
        country: '', address: '', idCardImage: '', lawyerRegistryWebsite: '',
        generatedPdfBlob: null, uploadedAffidavit: '',
      },
    });
  });

  it('interrupts the details form with the IBP QR-scan step when Philippines is selected', async () => {
    await renderAtDetails();

    await selectCountry('Philippines');

    expect(await screen.findByText('Scan Your IBP QR Code')).toBeInTheDocument();
    // The rest of the details form (e.g. the name fields) is not shown while mid-scan.
    expect(screen.queryByText('Tell us about yourself')).not.toBeInTheDocument();
  });

  it('does not trigger the IBP step for a non-Philippine country', async () => {
    await renderAtDetails();

    await selectCountry('Japan');

    expect(screen.queryByText('Scan Your IBP QR Code')).not.toBeInTheDocument();
    expect(screen.getByText('Tell us about yourself')).toBeInTheDocument();
  });

  it('returns to the details form after skipping the IBP step', async () => {
    await renderAtDetails();

    await selectCountry('Philippines');
    await screen.findByText('Scan Your IBP QR Code');

    await userEvent.click(screen.getByRole('button', { name: "Skip — I'll upload my ID card instead" }));

    expect(await screen.findByText('Tell us about yourself')).toBeInTheDocument();
    expect(screen.queryByText('Scan Your IBP QR Code')).not.toBeInTheDocument();
  });

  it('does not re-trigger the IBP step if Philippines is re-selected after already attempting it', async () => {
    await renderAtDetails();

    await selectCountry('Philippines');
    await screen.findByText('Scan Your IBP QR Code');
    await userEvent.click(screen.getByRole('button', { name: "Skip — I'll upload my ID card instead" }));
    await screen.findByText('Tell us about yourself');

    // Switch away and back to Philippines — should stay on the form, not re-interrupt.
    await selectCountry('Japan');
    await selectCountry('Philippines');

    expect(screen.queryByText('Scan Your IBP QR Code')).not.toBeInTheDocument();
    expect(screen.getByText('Tell us about yourself')).toBeInTheDocument();
  });

  it('requires first name, last name, and country before Continue is enabled', async () => {
    await renderAtDetails();

    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();

    await userEvent.type(screen.getByLabelText('First name'), 'Juan');
    await userEvent.type(screen.getByLabelText('Last name'), 'Dela Cruz');
    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();

    await selectCountry('Japan');
    expect(screen.getByRole('button', { name: 'Continue' })).not.toBeDisabled();
  });
});
