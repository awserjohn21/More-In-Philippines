import { render, screen, waitFor, fireEvent, within } from '@testing-library/react';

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

// A dark teal logo, measured the way the browser would.
jest.mock('../../components/Misc/logoContrast', () => {
  const actual = jest.requireActual('../../components/Misc/logoContrast');
  return { ...actual, measureLogo: () => Promise.resolve(0.03) };
});

const mockedApi = api as unknown as { get: jest.Mock; put: jest.Mock };
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><path fill="#183a40" d="M0 0h10v10H0z"/></svg>';

async function withDarkLogo() {
  mockedApi.get.mockResolvedValue({ data: { ...EMPTY_BRANDING } });
  render(<BrandingPanel />);
  await screen.findByRole('radiogroup', { name: 'Brand mark' });
  fireEvent.change(screen.getByTestId('logo-file'), {
    target: { files: [new File([SVG], 'logo.svg', { type: 'image/svg+xml' })] },
  });
}

describe('Branding preview backs a dark logo where it sits on dark', () => {
  beforeEach(() => mockedApi.get.mockReset());

  it('in the dashboard sidebar header', async () => {
    await withDarkLogo();
    const header = await screen.findByTestId('header-preview');
    // A transparent logo is drawn as its shape in the dark-surface colour, not put on a plate.
    await waitFor(() => expect(within(header).getByTestId('logo-shape')).toHaveStyle({ backgroundColor: '#ffffff' }));
    expect(within(header).queryByTestId('logo-plate')).not.toBeInTheDocument();
  });

  it('not in the public top bar without a banner, which is light', async () => {
    await withDarkLogo();
    const topbar = await screen.findByTestId('topbar-preview');
    await waitFor(() => expect(topbar.querySelector('img')).toBeInTheDocument());
    expect(within(topbar).queryByTestId('logo-plate')).not.toBeInTheDocument();
  });
});
