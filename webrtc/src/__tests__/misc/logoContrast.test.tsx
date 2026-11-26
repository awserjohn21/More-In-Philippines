import { render, screen, waitFor } from '@testing-library/react';
import { ThemeProvider, createTheme } from '@mui/material/styles';

import { logoLuminance, plateFor } from '../../components/Misc/logoContrast';

const { logoHasClearBackground } = jest.requireActual('../../components/Misc/logoContrast');
import BrandLogoImage from '../../components/Misc/BrandLogoImage';

jest.mock('../../components/Misc/logoContrast', () => {
  const actual = jest.requireActual('../../components/Misc/logoContrast');
  return {
    ...actual,
    measureLogo: jest.fn((src: string) =>
      Promise.resolve(src.includes('white') ? 1 : src.includes('black') ? 0.01 : 0.2),
    ),
    logoHasClearBackground: jest.fn((src: string) => Promise.resolve(src.includes('clear'))),
  };
});

/** RGBA pixels: `n` copies of one colour. */
const pixels = (n: number, rgba: [number, number, number, number]) =>
  new Uint8ClampedArray(Array.from({ length: n }, () => rgba).flat());

describe('logoLuminance', () => {
  it('is null for a fully transparent image', () => {
    expect(logoLuminance(pixels(100, [255, 255, 255, 0]))).toBeNull();
  });

  it('ignores transparent pixels', () => {
    const p = new Uint8ClampedArray([...pixels(50, [255, 255, 255, 255]), ...pixels(50, [0, 0, 0, 0])]);
    expect(logoLuminance(p)).toBeCloseTo(1, 2);
  });
});

describe('plateFor', () => {
  const lum = (rgba: [number, number, number, number]) => logoLuminance(pixels(10, rgba));

  it('backs a white logo on a light surface, not on a dark one', () => {
    expect(plateFor(lum([255, 255, 255, 255]), 'light')).toBe('dark');
    expect(plateFor(lum([255, 255, 255, 255]), 'dark')).toBeNull();
  });

  it('backs a black logo on a dark surface, not on a light one', () => {
    expect(plateFor(lum([10, 10, 10, 255]), 'dark')).toBe('light');
    expect(plateFor(lum([10, 10, 10, 255]), 'light')).toBeNull();
  });

  it('backs a dark teal brand logo on a dark surface (reported: it vanished in dark mode)', () => {
    expect(plateFor(lum([24, 58, 64, 255]), 'dark')).toBe('light');
  });

  it('leaves a mid-tone coloured logo alone on both', () => {
    expect(plateFor(lum([200, 40, 40, 255]), 'light')).toBeNull();
    expect(plateFor(lum([200, 40, 40, 255]), 'dark')).toBeNull();
  });

  it('never backs an image it could not read', () => {
    expect(plateFor(null, 'light')).toBeNull();
  });
});

const inMode = (mode: 'light' | 'dark', node: React.ReactNode) =>
  render(<ThemeProvider theme={createTheme({ palette: { mode } })}>{node}</ThemeProvider>);

describe('BrandLogoImage', () => {
  it('puts a white logo on a dark plate in light mode', async () => {
    inMode('light', <BrandLogoImage src="data:white-logo" height={24} />);
    await waitFor(() => expect(screen.getByTestId('logo-plate')).toHaveAttribute('data-plate', 'dark'));
  });

  it('shows a white logo as is in dark mode', async () => {
    inMode('dark', <BrandLogoImage src="data:white-logo" height={24} />);
    await waitFor(() => expect(document.querySelector('img')).toBeInTheDocument());
    expect(screen.queryByTestId('logo-plate')).not.toBeInTheDocument();
  });

  it('puts a black logo on a light plate in dark mode', async () => {
    inMode('dark', <BrandLogoImage src="data:black-logo" height={24} />);
    await waitFor(() => expect(screen.getByTestId('logo-plate')).toHaveAttribute('data-plate', 'light'));
  });

  it('shows a black logo as is in light mode', async () => {
    inMode('light', <BrandLogoImage src="data:black-logo" height={24} />);
    await waitFor(() => expect(document.querySelector('img')).toBeInTheDocument());
    expect(screen.queryByTestId('logo-plate')).not.toBeInTheDocument();
  });

  it('follows an explicit surface over the theme, for the light/dark preview', async () => {
    inMode('light', <BrandLogoImage src="data:white-logo" height={24} surface="dark" />);
    await waitFor(() => expect(document.querySelector('img')).toBeInTheDocument());
    expect(screen.queryByTestId('logo-plate')).not.toBeInTheDocument();
  });

  it('draws a clear white logo as its black shape in light mode, with no plate', async () => {
    inMode('light', <BrandLogoImage src="data:clear-white-logo" height={24} />);
    await waitFor(() => expect(screen.getByTestId('logo-shape')).toHaveStyle({ backgroundColor: '#000000' }));
    expect(screen.queryByTestId('logo-plate')).not.toBeInTheDocument();
  });

  it('draws a clear black logo as its white shape in dark mode', async () => {
    inMode('dark', <BrandLogoImage src="data:clear-black-logo" height={24} />);
    await waitFor(() => expect(screen.getByTestId('logo-shape')).toHaveStyle({ backgroundColor: '#ffffff' }));
  });

  it('draws the shape in the ink it is given', async () => {
    inMode('light', <BrandLogoImage src="data:clear-white-logo" height={24} ink="#123456" />);
    await waitFor(() => expect(screen.getByTestId('logo-shape')).toHaveStyle({ backgroundColor: '#123456' }));
  });

  it('shows a clear white logo as is in dark mode', async () => {
    inMode('dark', <BrandLogoImage src="data:clear-white-logo" height={24} />);
    await waitFor(() => expect(document.querySelector('img')).toBeInTheDocument());
    expect(screen.queryByTestId('logo-shape')).not.toBeInTheDocument();
  });
});

describe('logoHasClearBackground', () => {
  it('counts an SVG as clear', async () => {
    await expect(logoHasClearBackground('data:image/svg+xml;base64,PHN2Zy8+')).resolves.toBe(true);
  });
});
