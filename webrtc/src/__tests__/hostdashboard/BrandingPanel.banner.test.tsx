import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';

import api from '../../components/Utils/apiClient';
import BrandingPanel from '../../components/SuperAdmin/Branding/BrandingPanel';
import { showAlert } from '../../components/Utils/AlertContext';
import { lightTheme } from '../../theme';

jest.mock('../../components/Utils/apiClient', () => ({
  __esModule: true,
  default: { get: jest.fn(), put: jest.fn() },
  extractApiError: jest.fn(() => 'server said no'),
}));
jest.mock('../../components/Utils/AlertContext', () => ({ showAlert: jest.fn(), showConfirm: jest.fn() }));
jest.mock('../../components/SuperAdmin/hostChrome', () => ({
  HostPageHeader: ({ title }: { title: string }) => <h1>{title}</h1>,
}));
jest.mock('../../components/SuperAdmin/Branding/OrganizationListPicker', () => ({
  __esModule: true,
  default: () => null,
}));

const mockedApi = api as unknown as { get: jest.Mock; put: jest.Mock };

const branding = {
  product_name: null, welcome_line: null, accent_color: null, sidebar_color: null, highlight_color: null,
  icon_key: null, logo_data_url: null, banner_headline: null, banner_image_data_url: null,
};

const renderPanel = () => render(<ThemeProvider theme={lightTheme}><BrandingPanel /></ThemeProvider>);

beforeEach(() => {
  jest.clearAllMocks();
  mockedApi.get.mockResolvedValue({ data: branding });
});

describe('BrandingPanel landing banner', () => {
  it('sends the headline and warns when the Nostr listing was not updated', async () => {
    mockedApi.put.mockResolvedValue({
      data: { ...branding, banner_headline: 'Justice, simplified', directory: { configured: true, published: false, error: 'relay down' } },
    });
    renderPanel();
    fireEvent.change(await screen.findByLabelText('Banner headline'), { target: { value: 'Justice, simplified' } });
    expect(screen.getByTestId('banner-preview')).toHaveTextContent('Justice, simplified');
    fireEvent.click(screen.getByRole('button', { name: 'Save branding' }));

    await waitFor(() => expect(mockedApi.put).toHaveBeenCalled());
    expect(mockedApi.put.mock.calls[0][1]).toMatchObject({ banner_headline: 'Justice, simplified', banner_image_data_url: null });
    expect(await screen.findByText(/organization listing could not be updated on Nostr: relay down/)).toBeInTheDocument();
  });

  it('rejects an oversized banner image client-side', async () => {
    renderPanel();
    const input = await screen.findByTestId('banner-file');
    const big = new File([new Uint8Array(2 * 1024 * 1024 + 1)], 'big.png', { type: 'image/png' });
    fireEvent.change(input, { target: { files: [big] } });
    expect(showAlert).toHaveBeenCalledWith(expect.stringMatching(/smaller than 2 MB/), 'warning');
    expect(screen.queryByRole('button', { name: 'Remove banner image' })).not.toBeInTheDocument();
  });

  it('shows the existing banner image and lets it be removed', async () => {
    mockedApi.get.mockResolvedValue({ data: { ...branding, banner_image_data_url: 'data:image/png;base64,AAAA' } });
    renderPanel();
    fireEvent.click(await screen.findByRole('button', { name: 'Remove banner image' }));
    expect(screen.queryByRole('button', { name: 'Remove banner image' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Upload banner image' })).toBeInTheDocument();
  });
});
