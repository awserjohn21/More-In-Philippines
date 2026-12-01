import { render, screen } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { lightTheme, darkTheme } from '../../theme';
import BrandGlyph from '../../components/Misc/BrandGlyph';
import { useBrandingState } from '../../components/States/BrandingState';
import { EMPTY_BRANDING, type HostBranding } from '../../components/States/BrandingState';

jest.mock('../../components/Misc/logoContrast', () => ({
  ...jest.requireActual('../../components/Misc/logoContrast'),
  measureLogo: jest.fn(() => Promise.resolve(0.2)),
}));

const PNG = 'data:image/png;base64,AAAA';
const ORG = 'data:image/png;base64,BBBB';

const show = (branding: Partial<HostBranding>, theme = lightTheme) => {
  useBrandingState.setState({ branding: { ...EMPTY_BRANDING, ...branding } });
  return render(<ThemeProvider theme={theme}><BrandGlyph size={24} /></ThemeProvider>);
};

describe('BrandGlyph with an icon-kind logo', () => {
  it('draws the shape in the light-surface ink in light mode and the dark-surface ink in dark mode', () => {
    const base = { logo_data_url: PNG, logo_kind: 'icon' as const, icon_ink_light: 'black' as const, icon_ink_dark: 'white' as const };
    const light = show(base);
    expect(screen.getByTestId('brand-glyph-icon')).toHaveStyle({ backgroundColor: '#000000' });
    light.unmount();
    show(base, darkTheme);
    expect(screen.getByTestId('brand-glyph-icon')).toHaveStyle({ backgroundColor: '#ffffff' });
  });

  it('shows the image as uploaded when the logo is not an icon', () => {
    show({ logo_data_url: PNG, logo_kind: 'image' });
    expect(screen.queryByTestId('brand-glyph-icon')).not.toBeInTheDocument();
  });
});

describe('BrandGlyph with an organization icon', () => {
  it('uses it only when the Host chose to show it across the instance', () => {
    const base = { logo_data_url: PNG, org_icon_data_url: ORG };
    const off = show({ ...base, org_icon_everywhere: false });
    expect(document.querySelector(`img[src="${ORG}"]`)).toBeNull();
    off.unmount();
    show({ ...base, org_icon_everywhere: true });
    expect(document.querySelector(`img[src="${ORG}"]`)).not.toBeNull();
  });
});
