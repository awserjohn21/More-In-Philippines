import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';

import AffidavitGeneration from '../../components/Admin/Auth/signup/affidavitGeneration';
import { useAffidavitState, useIdState } from '../../components/States/AuthStates';

jest.mock('../../components/Utils/apiClient', () => ({
  __esModule: true,
  default: {
    post: jest.fn(),
  },
}));

// jspdf ships an ESM-only build that Jest's transform can't parse; this suite never
// exercises PDF generation, so a lightweight mock avoids pulling that module in at all.
jest.mock('jspdf', () => ({
  jsPDF: jest.fn().mockImplementation(() => ({
    setFontSize: jest.fn(),
    text: jest.fn(),
    addImage: jest.fn(),
    save: jest.fn(),
    output: jest.fn(),
  })),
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

describe('AffidavitGeneration — IBP QR-scan branch', () => {
  beforeEach(() => {
    useAffidavitState.setState({
      formData: {
        npub: '', submissionId: null, firstName: '', middleInitial: '', lastName: '',
        country: '', address: '', idCardImage: '', lawyerRegistryWebsite: '',
        generatedPdfBlob: null, uploadedAffidavit: '',
      },
    });
    useIdState.setState({ formData: { id: '' } });
  });

  it('interrupts the form with the IBP QR-scan step when Philippines is selected', async () => {
    render(
      <MemoryRouter>
        <AffidavitGeneration onNext={jest.fn()} onPrev={jest.fn()} />
      </MemoryRouter>
    );

    await selectCountry('Philippines');

    expect(await screen.findByText('Scan Your IBP QR Code')).toBeInTheDocument();
    // The rest of the affidavit form (e.g. the ID-card upload) is not shown while mid-scan.
    expect(screen.queryByText('Lawyer ID Card Photo')).not.toBeInTheDocument();
  });

  it('does not trigger the IBP step for a non-Philippine country', async () => {
    render(
      <MemoryRouter>
        <AffidavitGeneration onNext={jest.fn()} onPrev={jest.fn()} />
      </MemoryRouter>
    );

    await selectCountry('Japan');

    expect(screen.queryByText('Scan Your IBP QR Code')).not.toBeInTheDocument();
    expect(screen.getByText('Lawyer ID Card Photo')).toBeInTheDocument();
  });

  it('returns to the form after skipping the IBP step, leaving the self-upload flow available', async () => {
    render(
      <MemoryRouter>
        <AffidavitGeneration onNext={jest.fn()} onPrev={jest.fn()} />
      </MemoryRouter>
    );

    await selectCountry('Philippines');
    await screen.findByText('Scan Your IBP QR Code');

    await userEvent.click(screen.getByRole('button', { name: "Skip — I'll upload my ID card instead" }));

    expect(await screen.findByText('Lawyer ID Card Photo')).toBeInTheDocument();
    expect(screen.queryByText('Scan Your IBP QR Code')).not.toBeInTheDocument();
  });

  it('does not re-trigger the IBP step if Philippines is re-selected after already attempting it', async () => {
    render(
      <MemoryRouter>
        <AffidavitGeneration onNext={jest.fn()} onPrev={jest.fn()} />
      </MemoryRouter>
    );

    await selectCountry('Philippines');
    await screen.findByText('Scan Your IBP QR Code');
    await userEvent.click(screen.getByRole('button', { name: "Skip — I'll upload my ID card instead" }));
    await screen.findByText('Lawyer ID Card Photo');

    // Switch away and back to Philippines — should stay on the form, not re-interrupt.
    await selectCountry('Japan');
    await selectCountry('Philippines');

    expect(screen.queryByText('Scan Your IBP QR Code')).not.toBeInTheDocument();
    expect(screen.getByText('Lawyer ID Card Photo')).toBeInTheDocument();
  });
});
