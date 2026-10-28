import { render, screen, within } from '@testing-library/react';

import api from '../../components/Utils/apiClient';
import BrandingPanel from '../../components/SuperAdmin/Branding/BrandingPanel';
import { EMPTY_BRANDING } from '../../components/States/BrandingState';

jest.mock('../../components/Utils/apiClient', () => ({
  __esModule: true,
  default: { get: jest.fn(), put: jest.fn() },
  extractApiError: jest.fn(() => 'error'),
}));

jest.mock('../../components/Utils/AlertContext', () => ({
  __esModule: true,
  showAlert: jest.fn(),
  showConfirm: jest.fn(),
}));

const mockedApi = api as unknown as { get: jest.Mock; put: jest.Mock };

describe('BrandingPanel preview', () => {
  beforeEach(() => mockedApi.get.mockReset());

  it('shows MoreInLaw, as the login header does, when no name is saved', async () => {
    mockedApi.get.mockResolvedValue({ data: EMPTY_BRANDING });
    render(<BrandingPanel />);

    // The top bar preview also shows the name, so read the header preview only.
    const header = await screen.findByTestId('header-preview');
    expect(await within(header).findByText('MOREINLAW')).toBeInTheDocument();
    expect(screen.queryByText(/auto ?drafter/i)).not.toBeInTheDocument();
  });

  it("shows the Host's saved name", async () => {
    mockedApi.get.mockResolvedValue({ data: { ...EMPTY_BRANDING, product_name: 'Cruz Law' } });
    render(<BrandingPanel />);

    const header = await screen.findByTestId('header-preview');
    expect(await within(header).findByText('CRUZ LAW')).toBeInTheDocument();
  });

  it('shows no hero or welcome line on the landing preview', async () => {
    mockedApi.get.mockResolvedValue({ data: { ...EMPTY_BRANDING, welcome_line: 'Welcome to Cruz Law.' } });
    render(<BrandingPanel />);

    const landing = await screen.findByTestId('landing-preview');
    expect(within(landing).getByTestId('topbar-preview')).toBeInTheDocument();
    expect(within(landing).queryByTestId('banner-preview')).not.toBeInTheDocument();
    expect(within(landing).queryByText('Welcome to Cruz Law.')).not.toBeInTheDocument();
  });

  it('has the mascot offer the next step', async () => {
    mockedApi.get.mockResolvedValue({ data: EMPTY_BRANDING });
    render(<BrandingPanel />);

    const helper = await screen.findByTestId('branding-helper');
    expect(within(helper).getByText(/firm's name/)).toBeInTheDocument();
    expect(within(helper).getByRole('button', { name: 'Boop the mascot' })).toBeInTheDocument();
  });
});
