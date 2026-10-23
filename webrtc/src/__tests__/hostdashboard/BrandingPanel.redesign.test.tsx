import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import api from '../../components/Utils/apiClient';
import BrandingPanel from '../../components/SuperAdmin/Branding/BrandingPanel';
import { EMPTY_BRANDING } from '../../components/States/BrandingState';
import { useThemeState } from '../../components/States/ThemeState';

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

const TEAL = { accent_color: '#1f6f78', sidebar_color: '#102d37', highlight_color: '#b8860b' };

async function renderPanel(saved = { ...EMPTY_BRANDING, ...TEAL }) {
  mockedApi.get.mockResolvedValue({ data: saved });
  render(<BrandingPanel />);
  await screen.findByRole('radiogroup', { name: 'Colour scheme' });
}

describe('BrandingPanel redesign', () => {
  beforeEach(() => {
    mockedApi.get.mockReset();
    mockedApi.put.mockReset();
  });

  it('ticks the saved scheme and switches all three colours with one click', async () => {
    await renderPanel();
    const schemes = screen.getByRole('radiogroup', { name: 'Colour scheme' });
    expect(within(schemes).getByRole('radio', { name: 'Teal & Brass' })).toHaveAttribute('aria-checked', 'true');

    await userEvent.click(within(schemes).getByRole('radio', { name: 'Navy & Steel' }));
    await userEvent.click(screen.getByRole('button', { name: 'Set colours individually' }));

    const strip = screen.getByRole('group', { name: 'Your colours' });
    expect(within(strip).getByText('#16243a')).toBeInTheDocument();
    expect(within(strip).getByText('#1f3a5f')).toBeInTheDocument();
    expect(within(strip).getByText('#5f8fa8')).toBeInTheDocument();
  });

  it('shows hand-picked colours on their own strip and clears the scheme tick', async () => {
    await renderPanel();
    await userEvent.click(screen.getByRole('button', { name: 'Set colours individually' }));

    await userEvent.click(screen.getByRole('radio', { name: 'Accent #8c5c46' }));

    const strip = screen.getByRole('group', { name: 'Your colours' });
    expect(within(strip).getByText('#8c5c46')).toBeInTheDocument();
    const schemes = screen.getByRole('radiogroup', { name: 'Colour scheme' });
    expect(within(schemes).queryAllByRole('radio', { checked: true })).toHaveLength(0);

    await userEvent.click(screen.getByRole('button', { name: 'Hide individual colours' }));
    expect(screen.getByRole('button', { name: /custom colours in use/ })).toBeInTheDocument();
  });

  it('previews light or dark on its own, without changing the app', async () => {
    const appMode = useThemeState.getState().mode;
    await renderPanel();
    const preview = screen.getByRole('region', { name: 'Preview of the dashboard' });

    await userEvent.click(within(preview).getByRole('button', { name: 'Light' }));
    expect(preview).toHaveAttribute('data-preview-mode', 'light');
    await userEvent.click(within(preview).getByRole('button', { name: 'Dark' }));
    expect(preview).toHaveAttribute('data-preview-mode', 'dark');

    expect(useThemeState.getState().mode).toBe(appMode);
  });

  it('says whether text on buttons is easy to read', async () => {
    await renderPanel();
    expect(screen.getByText(/Text on buttons is easy to read/)).toBeInTheDocument();
  });

  it('shows the save bar only after a change, and Discard puts the saved values back', async () => {
    await renderPanel({ ...EMPTY_BRANDING, ...TEAL, product_name: 'Cruz Law' });
    expect(screen.queryByRole('button', { name: 'Save for everyone' })).not.toBeInTheDocument();

    const name = screen.getByLabelText('Product name');
    await userEvent.clear(name);
    await userEvent.type(name, 'Reyes Law');
    expect(screen.getByRole('button', { name: 'Save for everyone' })).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Discard' }));
    expect(screen.getByLabelText('Product name')).toHaveValue('Cruz Law');
    expect(screen.queryByRole('button', { name: 'Save for everyone' })).not.toBeInTheDocument();
  });

  it('saves every field from the save bar', async () => {
    mockedApi.put.mockImplementation((_url: string, body: Record<string, unknown>) => Promise.resolve({ data: { ...EMPTY_BRANDING, ...body } }));
    await renderPanel();
    await userEvent.click(screen.getByRole('radio', { name: 'Forest & Sage' }));

    await userEvent.click(screen.getByRole('button', { name: 'Save for everyone' }));

    await waitFor(() => expect(mockedApi.put).toHaveBeenCalledTimes(1));
    expect(mockedApi.put.mock.calls[0][1]).toEqual(expect.objectContaining({
      accent_color: '#2c6a50', sidebar_color: '#1c2b25', highlight_color: '#7a9a7e',
    }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Save for everyone' })).not.toBeInTheDocument());
  });

  it('keeps the Icon / Image brand mark and its icons', async () => {
    await renderPanel();
    expect(screen.getByRole('button', { name: 'Icon' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Image' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'gavel' })).toBeInTheDocument();
  });
});
