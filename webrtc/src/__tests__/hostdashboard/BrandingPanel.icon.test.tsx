import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';

import api from '../../components/Utils/apiClient';
import BrandingPanel from '../../components/SuperAdmin/Branding/BrandingPanel';
import { showAlert } from '../../components/Utils/AlertContext';
import { BAD_CONTRAST_WARNING, ICON_NOT_TRANSPARENT, builtInIconToPngDataUrl, pngHasTransparentBackground, svgFileToPngDataUrl } from '../../components/Utils/brandIcon';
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
// jsdom has no canvas, so the two helpers that draw are replaced; the pure ones stay real.
jest.mock('../../components/Utils/brandIcon', () => ({
  ...jest.requireActual('../../components/Utils/brandIcon'),
  svgFileToPngDataUrl: jest.fn(),
  builtInIconToPngDataUrl: jest.fn(),
  pngHasTransparentBackground: jest.fn(),
}));

const mockedApi = api as unknown as { get: jest.Mock; put: jest.Mock };
const mockedSvg = svgFileToPngDataUrl as jest.Mock;
const mockedTransparent = pngHasTransparentBackground as jest.Mock;
const mockedBuiltIn = builtInIconToPngDataUrl as jest.Mock;

const PNG_URL = 'data:image/png;base64,AAAA';

const branding = {
  product_name: null, welcome_line: null, accent_color: null, sidebar_color: null, highlight_color: null,
  icon_key: null, logo_data_url: null, banner_headline: null, banner_image_data_url: null,
  privacy_org_name: null, privacy_org_address: null, privacy_contact_name: null, privacy_contact_email: null,
  logo_kind: 'image', icon_tile_bg: null, icon_tile_ink: null, icon_ink_light: null, icon_ink_dark: null,
  org_icon_data_url: null, org_icon_everywhere: false,
};

const renderPanel = () => render(<ThemeProvider theme={lightTheme}><BrandingPanel /></ThemeProvider>);
const svgFile = () => new File(['<svg xmlns="http://www.w3.org/2000/svg"/>'], 'mark.svg', { type: 'image/svg+xml' });
const pngFile = () => new File([new Uint8Array([137, 80, 78, 71])], 'mark.png', { type: 'image/png' });
const radio = (name: string) => screen.getByRole('radio', { name });

async function uploadLogo(file: File) {
  const input = await screen.findByTestId('logo-file');
  fireEvent.change(input, { target: { files: [file] } });
}

const recolourSwitch = () => screen.findByLabelText('Recolour as an icon');

/** A transparent upload turns Recolour on by itself. */
async function uploadIcon(file: File) {
  await uploadLogo(file);
  await waitFor(async () => expect(await recolourSwitch()).toBeChecked());
}

beforeEach(() => {
  jest.clearAllMocks();
  mockedApi.get.mockResolvedValue({ data: branding });
  mockedApi.put.mockResolvedValue({ data: branding });
  mockedSvg.mockResolvedValue(PNG_URL);
  mockedBuiltIn.mockResolvedValue(PNG_URL);
  mockedTransparent.mockResolvedValue(true);
});

describe('BrandingPanel icon upload', () => {
  it('takes the usual image types and SVG, and turns Recolour on by itself for a transparent SVG', async () => {
    renderPanel();
    const input = await screen.findByTestId('logo-file');
    expect(input).toHaveAttribute('accept', 'image/png,image/jpeg,image/webp,image/svg+xml');
    expect(screen.queryByLabelText('Recolour as an icon')).not.toBeInTheDocument();
    await uploadLogo(svgFile());
    await waitFor(async () => expect(await recolourSwitch()).toBeChecked());
    expect(await screen.findByTestId('icon-previews')).toBeInTheDocument();
    expect(showAlert).not.toHaveBeenCalled();
  });

  it('turns Recolour on by itself for a transparent PNG', async () => {
    renderPanel();
    await uploadIcon(pngFile());
    expect(await screen.findByTestId('icon-previews')).toBeInTheDocument();
  });

  it('encourages a white icon on a transparent background', async () => {
    renderPanel();
    await uploadLogo(svgFile());
    await recolourSwitch();
    expect(screen.getByText(/white icon on a transparent background/i)).toBeInTheDocument();
  });

  it('turns an uploaded SVG into a PNG and shows the colour choices', async () => {
    renderPanel();
    await uploadIcon(svgFile());

    const previews = await screen.findByTestId('icon-previews');
    expect(mockedSvg).toHaveBeenCalled();
    // One tile: the logo outside the app. The app's own look is not previewed here.
    expect(within(previews).getAllByTestId('brand-icon-tile')).toHaveLength(1);
    for (const group of ['Light surface icon colour', 'Dark surface icon colour', 'Outside logo background', 'Outside logo icon colour']) {
      expect(screen.getByRole('radiogroup', { name: group })).toBeInTheDocument();
    }
    for (const label of ['Automatic', 'Accent', 'Sidebar', 'Highlight', 'Black', 'White']) {
      expect(radio(`${label} icon for light surfaces`)).toBeInTheDocument();
      expect(radio(`${label} icon for dark surfaces`)).toBeInTheDocument();
    }
    for (const label of ['Accent', 'Sidebar', 'Highlight', 'Black', 'White']) {
      expect(radio(`${label} background`)).toBeInTheDocument();
    }
  });

  it('offers the dark-mode shades as backgrounds while the colours are still at their defaults', async () => {
    renderPanel();
    await uploadIcon(svgFile());
    await screen.findByTestId('icon-previews');
    for (const label of ['Accent', 'Sidebar', 'Highlight']) {
      expect(radio(`${label} (dark mode) background`)).toBeInTheDocument();
    }
  });

  it('hides a dark-mode shade that would repeat the Host\'s own colour', async () => {
    mockedApi.get.mockResolvedValue({ data: { ...branding, accent_color: '#1f6f78' } });
    renderPanel();
    await uploadIcon(svgFile());
    await screen.findByTestId('icon-previews');
    expect(screen.queryByRole('radio', { name: 'Accent (dark mode) background' })).not.toBeInTheDocument();
    expect(radio('Sidebar (dark mode) background')).toBeInTheDocument();
  });

  it('saves a dark-mode background', async () => {
    renderPanel();
    await uploadIcon(svgFile());
    await screen.findByTestId('icon-previews');
    fireEvent.click(radio('Sidebar (dark mode) background'));
    fireEvent.click(screen.getByRole('button', { name: 'Save for everyone' }));
    await waitFor(() => expect(mockedApi.put).toHaveBeenCalled());
    expect(mockedApi.put.mock.calls[0][1]).toMatchObject({ icon_tile_bg: 'sidebar_dark' });
  });

  it('starts on automatic icon colours, an accent tile and the dark-surface colour', async () => {
    renderPanel();
    await uploadIcon(svgFile());
    await screen.findByTestId('icon-previews');
    expect(radio('Automatic icon for light surfaces')).toHaveAttribute('aria-checked', 'true');
    expect(radio('Automatic icon for dark surfaces')).toHaveAttribute('aria-checked', 'true');
    expect(radio('Accent background')).toHaveAttribute('aria-checked', 'true');
    expect(radio('Dark-surface colour')).toHaveAttribute('aria-checked', 'true');
    expect(screen.queryByText(BAD_CONTRAST_WARNING)).not.toBeInTheDocument();
  });

  it('keeps an opaque PNG as an image with Recolour off and no warning', async () => {
    mockedTransparent.mockResolvedValue(false);
    renderPanel();
    await uploadLogo(pngFile());
    await waitFor(() => expect(mockedTransparent).toHaveBeenCalled());
    expect(await recolourSwitch()).not.toBeChecked();
    expect(showAlert).not.toHaveBeenCalled();
    expect(screen.queryByTestId('icon-previews')).not.toBeInTheDocument();
  });

  it('refuses an opaque PNG when Recolour is turned on by hand', async () => {
    mockedTransparent.mockResolvedValue(false);
    renderPanel();
    await uploadLogo(pngFile());
    await waitFor(() => expect(mockedTransparent).toHaveBeenCalled());
    fireEvent.click(await recolourSwitch());
    await waitFor(() => expect(showAlert).toHaveBeenCalledWith(ICON_NOT_TRANSPARENT, 'warning'));
    expect(screen.queryByTestId('icon-previews')).not.toBeInTheDocument();
  });

  it('shows the reason when an SVG cannot be read, once Recolour is turned on by hand', async () => {
    mockedSvg.mockRejectedValue(new Error("We couldn't read this SVG."));
    renderPanel();
    await uploadLogo(svgFile());
    await waitFor(() => expect(mockedSvg).toHaveBeenCalled());
    expect(showAlert).not.toHaveBeenCalled();
    fireEvent.click(await recolourSwitch());
    await waitFor(() => expect(showAlert).toHaveBeenCalledWith("We couldn't read this SVG.", 'warning'));
    expect(screen.queryByTestId('icon-previews')).not.toBeInTheDocument();
  });

  it('saves the icon colours and the outside logo choices', async () => {
    renderPanel();
    await uploadIcon(svgFile());
    await screen.findByTestId('icon-previews');
    fireEvent.click(radio('Highlight icon for dark surfaces'));
    fireEvent.click(radio('Black background'));
    fireEvent.click(radio('Light-surface colour'));
    fireEvent.click(screen.getByRole('button', { name: 'Save for everyone' }));

    await waitFor(() => expect(mockedApi.put).toHaveBeenCalled());
    expect(mockedApi.put.mock.calls[0][1]).toMatchObject({
      logo_data_url: PNG_URL,
      logo_kind: 'icon',
      icon_ink_light: '',
      icon_ink_dark: 'highlight',
      icon_tile_bg: 'black',
      icon_tile_ink: 'light',
    });
    expect(mockedApi.put.mock.calls[0][1]).not.toHaveProperty('icon_bg_light');
  });

  it('calls a hard-to-see outside logo bad design but still lets it be saved', async () => {
    renderPanel();
    await uploadIcon(svgFile());
    await screen.findByTestId('icon-previews');
    // The outside logo uses the dark-surface colour by default: accent icon on the accent tile.
    fireEvent.click(radio('Accent icon for dark surfaces'));
    expect(screen.getByText(BAD_CONTRAST_WARNING)).toBeInTheDocument();
    expect(screen.getAllByText(/bad design/i)).toHaveLength(1);

    fireEvent.click(screen.getByRole('button', { name: 'Save for everyone' }));
    await waitFor(() => expect(mockedApi.put).toHaveBeenCalled());
    expect(mockedApi.put.mock.calls[0][1]).toMatchObject({ icon_ink_dark: 'accent', icon_tile_bg: '', icon_tile_ink: '' });
  });

  it('clears the warning once the outside logo is readable', async () => {
    renderPanel();
    await uploadIcon(svgFile());
    await screen.findByTestId('icon-previews');
    fireEvent.click(radio('Accent icon for dark surfaces'));
    expect(screen.getByText(BAD_CONTRAST_WARNING)).toBeInTheDocument();
    fireEvent.click(radio('White background'));
    expect(screen.queryByText(BAD_CONTRAST_WARNING)).not.toBeInTheDocument();
  });

  it('does not warn about an icon colour the outside logo does not use', async () => {
    renderPanel();
    await uploadIcon(svgFile());
    await screen.findByTestId('icon-previews');
    fireEvent.click(radio('Accent icon for light surfaces'));
    expect(screen.queryByText(BAD_CONTRAST_WARNING)).not.toBeInTheDocument();
  });

  it('refuses to recolour a JPEG and keeps it as an image', async () => {
    renderPanel();
    await uploadLogo(new File([new Uint8Array([255, 216, 255])], 'photo.jpg', { type: 'image/jpeg' }));
    fireEvent.click(await recolourSwitch());
    await waitFor(() => expect(showAlert).toHaveBeenCalledWith(expect.stringMatching(/can be recoloured/), 'warning'));
    expect(await recolourSwitch()).not.toBeChecked();
    expect(screen.queryByTestId('icon-previews')).not.toBeInTheDocument();
  });

  it('refuses a new opaque PNG while recolouring is on and keeps the icon already there', async () => {
    renderPanel();
    await uploadIcon(svgFile());
    await screen.findByTestId('icon-previews');
    mockedTransparent.mockResolvedValue(false);
    await uploadLogo(pngFile());
    await waitFor(() => expect(showAlert).toHaveBeenCalledWith(ICON_NOT_TRANSPARENT, 'warning'));
    expect(screen.getByTestId('icon-previews')).toBeInTheDocument();
  });

  it('switching recolouring off brings the uploaded SVG back and saves it as an image', async () => {
    renderPanel();
    await uploadIcon(svgFile());
    await screen.findByTestId('icon-previews');
    fireEvent.click(await recolourSwitch());
    expect(screen.queryByTestId('icon-previews')).not.toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'Save for everyone' }));
    await waitFor(() => expect(mockedApi.put).toHaveBeenCalled());
    expect(mockedApi.put.mock.calls[0][1]).toMatchObject({ logo_kind: 'image' });
    expect(mockedApi.put.mock.calls[0][1].logo_data_url).toMatch(/^data:image\/svg\+xml/);
  });

  it('saves a plain image upload as an image', async () => {
    renderPanel();
    await uploadLogo(new File([new Uint8Array([255, 216, 255])], 'photo.jpg', { type: 'image/jpeg' }));
    // The save bar appears once the file has been read and the form is dirty.
    fireEvent.click(await screen.findByRole('button', { name: 'Save for everyone' }));
    expect(screen.queryByTestId('icon-previews')).not.toBeInTheDocument();

    await waitFor(() => expect(mockedApi.put).toHaveBeenCalled());
    expect(mockedApi.put.mock.calls[0][1]).toMatchObject({ logo_kind: 'image' });
  });

  it('opens a saved icon with recolouring on and its saved choices selected', async () => {
    mockedApi.get.mockResolvedValue({
      data: {
        ...branding, logo_data_url: PNG_URL, logo_kind: 'icon',
        icon_tile_bg: 'white', icon_tile_ink: 'light', icon_ink_light: 'black', icon_ink_dark: 'highlight',
      },
    });
    renderPanel();
    await screen.findByTestId('icon-previews');
    expect(await recolourSwitch()).toBeChecked();
    expect(radio('White background')).toHaveAttribute('aria-checked', 'true');
    expect(radio('Light-surface colour')).toHaveAttribute('aria-checked', 'true');
    expect(radio('Black icon for light surfaces')).toHaveAttribute('aria-checked', 'true');
    expect(radio('Highlight icon for dark surfaces')).toHaveAttribute('aria-checked', 'true');
  });

  it('drops an uploaded icon when a bundled icon is picked, so the two never both stay set', async () => {
    mockedApi.get.mockResolvedValue({ data: { ...branding, logo_data_url: PNG_URL, logo_kind: 'icon' } });
    renderPanel();
    await screen.findByTestId('icon-previews');
    fireEvent.click(screen.getByRole('radio', { name: 'Gavel' }));
    expect(screen.queryByTestId('icon-previews')).not.toBeInTheDocument();
    expect(await recolourSwitch()).not.toBeChecked();
  });
});

describe('BrandingPanel recolour for a bundled icon', () => {
  it('offers Recolour beside Upload separate logo instead once an icon is picked', async () => {
    renderPanel();
    await screen.findByRole('radio', { name: 'Gavel' });
    expect(screen.queryByLabelText('Recolour as an icon')).not.toBeInTheDocument();
    fireEvent.click(radio('Gavel'));
    expect(await recolourSwitch()).not.toBeChecked();
    expect(screen.getByRole('button', { name: 'Upload separate logo instead' })).toBeInTheDocument();
  });

  it('saves a recoloured bundled icon as an icon-kind PNG and keeps it the chosen icon', async () => {
    renderPanel();
    await screen.findByRole('radio', { name: 'Gavel' });
    fireEvent.click(radio('Gavel'));
    fireEvent.click(await recolourSwitch());
    await screen.findByTestId('icon-previews');
    expect(radio('Gavel')).toHaveAttribute('aria-checked', 'true');
    expect(screen.queryByRole('button', { name: 'Replace your logo' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save for everyone' }));
    await waitFor(() => expect(mockedApi.put).toHaveBeenCalled());
    expect(mockedApi.put.mock.calls[0][1]).toMatchObject({ icon_key: 'gavel', logo_data_url: PNG_URL, logo_kind: 'icon' });
  });

  it('draws the new shape when another bundled icon is picked while recolouring', async () => {
    renderPanel();
    await screen.findByRole('radio', { name: 'Gavel' });
    fireEvent.click(radio('Gavel'));
    fireEvent.click(await recolourSwitch());
    await screen.findByTestId('icon-previews');
    fireEvent.click(radio('Shield'));
    await waitFor(() => expect(mockedBuiltIn).toHaveBeenCalledTimes(2));
    expect(radio('Shield')).toHaveAttribute('aria-checked', 'true');
  });

  it('turning Recolour off returns to the plain icon with no logo saved', async () => {
    renderPanel();
    await screen.findByRole('radio', { name: 'Gavel' });
    fireEvent.click(radio('Gavel'));
    fireEvent.click(await recolourSwitch());
    await screen.findByTestId('icon-previews');
    fireEvent.click(await recolourSwitch());
    expect(screen.queryByTestId('icon-previews')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save for everyone' }));
    await waitFor(() => expect(mockedApi.put).toHaveBeenCalled());
    expect(mockedApi.put.mock.calls[0][1]).toMatchObject({ icon_key: 'gavel', logo_data_url: '', logo_kind: 'image' });
  });
});
