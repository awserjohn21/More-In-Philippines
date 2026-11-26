import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';

import api from '../../components/Utils/apiClient';
import BrandingPanel from '../../components/SuperAdmin/Branding/BrandingPanel';
import { EMPTY_BRANDING } from '../../components/States/BrandingState';
import { builtInIconToPngDataUrl, pngHasTransparentBackground, svgFileToPngDataUrl } from '../../components/Utils/brandIcon';

jest.mock('../../components/Utils/apiClient', () => ({
  __esModule: true,
  default: { get: jest.fn(), put: jest.fn() },
  extractApiError: jest.fn(() => 'error'),
}));
jest.mock('../../components/Utils/AlertContext', () => ({ showAlert: jest.fn(), showConfirm: jest.fn() }));
// A white logo: the one that gets a dark plate on a light surface.
jest.mock('../../components/Misc/logoContrast', () => ({
  ...jest.requireActual('../../components/Misc/logoContrast'),
  measureLogo: () => Promise.resolve(0.95),
}));
jest.mock('../../components/Utils/brandIcon', () => ({
  ...jest.requireActual('../../components/Utils/brandIcon'),
  svgFileToPngDataUrl: jest.fn(),
  builtInIconToPngDataUrl: jest.fn(),
  pngHasTransparentBackground: jest.fn(),
}));

const mockedApi = api as unknown as { get: jest.Mock; put: jest.Mock };
const PNG_URL = 'data:image/png;base64,AAAA';
const svgFile = () => new File(['<svg xmlns="http://www.w3.org/2000/svg"/>'], 'mark.svg', { type: 'image/svg+xml' });

beforeEach(() => {
  jest.clearAllMocks();
  mockedApi.get.mockResolvedValue({ data: { ...EMPTY_BRANDING } });
  (svgFileToPngDataUrl as jest.Mock).mockResolvedValue(PNG_URL);
  (builtInIconToPngDataUrl as jest.Mock).mockResolvedValue(PNG_URL);
  (pngHasTransparentBackground as jest.Mock).mockResolvedValue(true);
});

async function uploadWhiteLogo() {
  render(<BrandingPanel />);
  fireEvent.change(await screen.findByTestId('logo-file'), { target: { files: [svgFile()] } });
  return screen.findByRole('region', { name: 'Logo on light and dark' });
}

const recolour = async () => fireEvent.click(await screen.findByLabelText('Recolour as an icon'));

describe('Branding preview plate behind the logo', () => {
  it('keeps the plate behind a white image logo on light', async () => {
    const cards = await uploadWhiteLogo();
    await waitFor(() => expect(within(cards).getByTestId('logo-plate')).toBeInTheDocument());
    expect(within(cards).queryByTestId('logo-surface-icon')).not.toBeInTheDocument();
  });

  it('draws a recoloured icon in each surface ink with no plate', async () => {
    await uploadWhiteLogo();
    await recolour();
    await screen.findByTestId('icon-previews');
    const cards = screen.getByRole('region', { name: 'Logo on light and dark' });
    const [onLight, onDark] = within(cards).getAllByTestId('logo-surface-icon');
    // Automatic ink: black on the white card, white on the dark one.
    expect(onLight).toHaveStyle({ backgroundColor: '#000000' });
    expect(onDark).toHaveStyle({ backgroundColor: '#ffffff' });
    expect(within(cards).queryByTestId('logo-plate')).not.toBeInTheDocument();
  });

  it('draws the recoloured icon, not a plated image, in the upload tile and the previews', async () => {
    await uploadWhiteLogo();
    await recolour();
    await screen.findByTestId('icon-previews');
    const tile = screen.getByRole('button', { name: 'Replace your logo' });
    expect(within(tile).getByTestId('logo-surface-icon')).toBeInTheDocument();
    for (const id of ['header-preview', 'landing-preview']) {
      const preview = screen.getByTestId(id);
      expect(within(preview).getAllByTestId('brand-glyph-icon').length).toBeGreaterThan(0);
      expect(within(preview).queryByTestId('logo-plate')).not.toBeInTheDocument();
    }
    expect(screen.queryByTestId('logo-plate')).not.toBeInTheDocument();
  });

  it('shows the light and dark cards for a recoloured built-in icon, without Remove logo', async () => {
    render(<BrandingPanel />);
    fireEvent.click(await screen.findByRole('radio', { name: 'Gavel' }));
    await recolour();
    const cards = await screen.findByRole('region', { name: 'Logo on light and dark' });
    expect(within(cards).getAllByTestId('logo-surface-icon')).toHaveLength(2);
    expect(screen.queryByRole('button', { name: 'Remove logo, use an icon' })).not.toBeInTheDocument();
  });
});
