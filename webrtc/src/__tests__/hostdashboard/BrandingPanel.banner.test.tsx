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
  ...jest.requireActual('../../components/SuperAdmin/hostChrome'),
  HostPageHeader: ({ title }: { title: string }) => <h1>{title}</h1>,
}));

const mockedApi = api as unknown as { get: jest.Mock; put: jest.Mock };

const branding = {
  product_name: null, welcome_line: null, accent_color: null, sidebar_color: null, highlight_color: null,
  icon_key: null, logo_data_url: null, banner_headline: null, banner_image_data_url: null,
  privacy_org_name: null, privacy_org_address: null, privacy_contact_name: null, privacy_contact_email: null,
};

const renderPanel = () => render(<ThemeProvider theme={lightTheme}><BrandingPanel /></ThemeProvider>);

beforeEach(() => {
  jest.clearAllMocks();
  mockedApi.get.mockResolvedValue({ data: branding });
});

describe('BrandingPanel top bar image', () => {
  it('has no headline field and leaves the headline alone on save', async () => {
    mockedApi.put.mockResolvedValue({ data: branding });
    renderPanel();
    await screen.findByText('Top bar image');
    expect(screen.queryByLabelText('Banner headline')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/welcome line/i), { target: { value: 'Hi' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save for everyone' }));

    await waitFor(() => expect(mockedApi.put).toHaveBeenCalled());
    const body = mockedApi.put.mock.calls[0][1];
    expect(body).not.toHaveProperty('banner_headline');
    expect(body).toMatchObject({ banner_image_data_url: null });
  });

  it('previews the image behind a mini top bar with the firm name', async () => {
    mockedApi.get.mockResolvedValue({ data: { ...branding, product_name: 'Cruz Law', banner_image_data_url: 'data:image/png;base64,AAAA' } });
    renderPanel();
    const bar = await screen.findByTestId('topbar-preview');
    expect(bar).toHaveTextContent('Cruz Law');
    expect(bar).toHaveStyle({ backgroundImage: expect.stringContaining('data:image/png;base64,AAAA') });
    expect(screen.queryByTestId('banner-preview')).not.toBeInTheDocument();
  });

  it('rejects an oversized banner image client-side', async () => {
    renderPanel();
    const input = await screen.findByTestId('banner-file');
    const big = new File([new Uint8Array(2 * 1024 * 1024 + 1)], 'big.png', { type: 'image/png' });
    fireEvent.change(input, { target: { files: [big] } });
    expect(showAlert).toHaveBeenCalledWith(expect.stringMatching(/smaller than 2 MB/), 'warning');
    expect(screen.queryByRole('button', { name: 'Remove top bar image' })).not.toBeInTheDocument();
  });

  it('shows the existing banner image and lets it be removed', async () => {
    mockedApi.get.mockResolvedValue({ data: { ...branding, banner_image_data_url: 'data:image/png;base64,AAAA' } });
    renderPanel();
    fireEvent.click(await screen.findByRole('button', { name: 'Remove top bar image' }));
    expect(screen.queryByRole('button', { name: 'Remove top bar image' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Upload top bar image' })).toBeInTheDocument();
  });
});

describe('BrandingPanel privacy notice contact', () => {
  it('loads, edits and sends the four privacy fields', async () => {
    mockedApi.get.mockResolvedValue({ data: { ...branding, privacy_org_name: 'Cruz Law' } });
    mockedApi.put.mockResolvedValue({ data: branding });
    renderPanel();
    expect(await screen.findByLabelText('Organisation name')).toHaveValue('Cruz Law');
    fireEvent.change(screen.getByLabelText('Organisation address'), { target: { value: '1 Main St\nManila' } });
    fireEvent.change(screen.getByLabelText('Privacy contact name'), { target: { value: 'DPO' } });
    fireEvent.change(screen.getByLabelText('Privacy contact email'), { target: { value: 'dpo@cruz.law' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save for everyone' }));

    await waitFor(() => expect(mockedApi.put).toHaveBeenCalled());
    expect(mockedApi.put.mock.calls[0][1]).toMatchObject({
      privacy_org_name: 'Cruz Law',
      privacy_org_address: '1 Main St\nManila',
      privacy_contact_name: 'DPO',
      privacy_contact_email: 'dpo@cruz.law',
    });
  });

  it('blocks saving a malformed contact email', async () => {
    renderPanel();
    fireEvent.change(await screen.findByLabelText('Privacy contact email'), { target: { value: 'not-an-email' } });
    expect(screen.getByText(/name@example\.org/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save for everyone' }));
    expect(mockedApi.put).not.toHaveBeenCalled();
    expect(showAlert).toHaveBeenCalledWith(expect.stringMatching(/privacy contact email/), 'warning');
  });
});
