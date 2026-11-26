import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';

import api from '../../components/Utils/apiClient';
import BrandingPanel from '../../components/SuperAdmin/Branding/BrandingPanel';
import { showAlert } from '../../components/Utils/AlertContext';
import { EMPTY_BRANDING } from '../../components/States/BrandingState';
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
const ORG_URL = 'data:image/png;base64,QkJCQg==';

const renderPanel = () => render(<ThemeProvider theme={lightTheme}><BrandingPanel /></ThemeProvider>);
const orgFile = (type = 'image/png', bytes = 4) => new File([new Uint8Array(bytes)], 'org.png', { type });

async function openSeparateLogo() {
  fireEvent.click(await screen.findByRole('radio', { name: 'Gavel' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Upload separate logo instead' }));
}

beforeEach(() => {
  jest.clearAllMocks();
  mockedApi.get.mockResolvedValue({ data: EMPTY_BRANDING });
  mockedApi.put.mockResolvedValue({ data: EMPTY_BRANDING });
});

describe('BrandingPanel organization icon', () => {
  it('uploads a separate icon and sends it, with the instance-wide switch off by default', async () => {
    renderPanel();
    await openSeparateLogo();
    fireEvent.change(screen.getByTestId('org-icon-file'), { target: { files: [orgFile()] } });
    await screen.findByTestId('org-icon-preview');
    expect(screen.getByLabelText('Use across the whole instance')).not.toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: 'Save for everyone' }));
    await waitFor(() => expect(mockedApi.put).toHaveBeenCalled());
    expect(mockedApi.put.mock.calls[0][1]).toMatchObject({
      org_icon_data_url: expect.stringMatching(/^data:image\/png;base64,/),
      org_icon_everywhere: false,
    });
  });

  it('sends the instance-wide choice, and the switch needs an icon first', async () => {
    renderPanel();
    await openSeparateLogo();
    expect(screen.getByLabelText('Use across the whole instance')).toBeDisabled();
    fireEvent.change(screen.getByTestId('org-icon-file'), { target: { files: [orgFile()] } });
    await screen.findByTestId('org-icon-preview');
    fireEvent.click(screen.getByLabelText('Use across the whole instance'));
    fireEvent.click(screen.getByRole('button', { name: 'Save for everyone' }));
    await waitFor(() => expect(mockedApi.put).toHaveBeenCalled());
    expect(mockedApi.put.mock.calls[0][1]).toMatchObject({ org_icon_everywhere: true });
  });

  it('shows a saved icon and clears it, turning the instance-wide choice off with it', async () => {
    mockedApi.get.mockResolvedValue({ data: { ...EMPTY_BRANDING, icon_key: 'gavel', org_icon_data_url: ORG_URL, org_icon_everywhere: true } });
    renderPanel();
    await screen.findByTestId('org-icon-preview');
    expect(screen.getByLabelText('Use across the whole instance')).toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: 'Remove organization icon' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save for everyone' }));
    await waitFor(() => expect(mockedApi.put).toHaveBeenCalled());
    expect(mockedApi.put.mock.calls[0][1]).toMatchObject({ org_icon_data_url: '', org_icon_everywhere: false });
  });

  it('refuses a file of the wrong type or over the size limit', async () => {
    renderPanel();
    await openSeparateLogo();
    fireEvent.change(screen.getByTestId('org-icon-file'), { target: { files: [orgFile('application/pdf')] } });
    expect(showAlert).toHaveBeenCalledWith(expect.stringMatching(/PNG, JPEG, WebP or SVG/), 'warning');
    fireEvent.change(screen.getByTestId('org-icon-file'), { target: { files: [orgFile('image/png', 300 * 1024)] } });
    expect(showAlert).toHaveBeenCalledWith(expect.stringMatching(/smaller than 256 KB/), 'warning');
    expect(screen.queryByTestId('org-icon-preview')).not.toBeInTheDocument();
  });
});
