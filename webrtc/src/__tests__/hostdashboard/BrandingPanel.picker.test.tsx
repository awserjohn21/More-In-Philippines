import { render, screen, waitFor, within, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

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

jest.mock('../../components/Misc/logoContrast', () => ({
  __esModule: true,
  logoLuminance: () => null,
  plateFor: () => null,
  measureLogo: () => Promise.resolve(null),
  logoHasClearBackground: () => Promise.resolve(false),
}));

const mockedApi = api as unknown as { get: jest.Mock; put: jest.Mock };
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><path fill="#fff" d="M0 0h10v10H0z"/></svg>';

async function renderPanel() {
  mockedApi.get.mockResolvedValue({ data: { ...EMPTY_BRANDING } });
  render(<BrandingPanel />);
  return screen.findByRole('radiogroup', { name: 'Brand mark' });
}

describe('Brand mark picker', () => {
  beforeEach(() => {
    mockedApi.get.mockReset();
    mockedApi.put.mockReset();
  });

  it('shows each bundled icon as a labelled tile, plus an upload tile', async () => {
    const group = await renderPanel();
    for (const label of ['Scales', 'Gavel', 'Courthouse', 'Document', 'Shield', 'Policy', 'Workspaces']) {
      expect(within(group).getByRole('radio', { name: label })).toBeInTheDocument();
    }
    expect(within(group).getByRole('button', { name: /upload your logo/i })).toBeInTheDocument();
  });

  it('marks the chosen icon', async () => {
    const group = await renderPanel();
    await userEvent.click(within(group).getByRole('radio', { name: 'Gavel' }));
    expect(within(group).getByRole('radio', { name: 'Gavel' })).toHaveAttribute('aria-checked', 'true');
  });

  it('accepts an SVG for the logo, but not for the top bar image', async () => {
    await renderPanel();
    expect(screen.getByTestId('logo-file')).toHaveAttribute('accept', expect.stringContaining('image/svg+xml'));
    expect(screen.getByTestId('banner-file')).not.toHaveAttribute('accept', expect.stringContaining('svg'));
  });

  it('shows an uploaded SVG logo on both a light and a dark background', async () => {
    await renderPanel();
    const file = new File([SVG], 'logo.svg', { type: 'image/svg+xml' });
    fireEvent.change(screen.getByTestId('logo-file'), { target: { files: [file] } });

    const preview = await screen.findByRole('region', { name: 'Logo on light and dark' });
    await waitFor(() => expect(preview.querySelectorAll('img[src^="data:image/svg+xml"]').length).toBe(2));
  });
});
