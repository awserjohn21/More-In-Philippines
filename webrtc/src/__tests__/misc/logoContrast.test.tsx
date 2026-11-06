import { render, screen, waitFor } from '@testing-library/react';
import { ThemeProvider, createTheme } from '@mui/material/styles';

import { logoTone, plateFor } from '../../components/Misc/logoContrast';
import BrandLogoImage from '../../components/Misc/BrandLogoImage';

jest.mock('../../components/Misc/logoContrast', () => {
  const actual = jest.requireActual('../../components/Misc/logoContrast');
  return {
    ...actual,
    measureLogo: jest.fn((src: string) =>
      Promise.resolve(src.includes('white') ? 'light' : src.includes('black') ? 'dark' : 'neutral'),
    ),
  };
});

/** RGBA pixels: `n` copies of one colour. */
const pixels = (n: number, rgba: [number, number, number, number]) =>
  new Uint8ClampedArray(Array.from({ length: n }, () => rgba).flat());

describe('logoTone', () => {
  it('calls a white logo on transparency light', () => {
    const p = new Uint8ClampedArray([...pixels(50, [255, 255, 255, 255]), ...pixels(50, [0, 0, 0, 0])]);
    expect(logoTone(p)).toBe('light');
  });

  it('calls a black logo on transparency dark', () => {
    const p = new Uint8ClampedArray([...pixels(50, [10, 10, 10, 255]), ...pixels(50, [0, 0, 0, 0])]);
    expect(logoTone(p)).toBe('dark');
  });

  it('calls a coloured logo neutral', () => {
    const p = new Uint8ClampedArray([...pixels(30, [255, 255, 255, 255]), ...pixels(70, [200, 30, 30, 255])]);
    expect(logoTone(p)).toBe('neutral');
  });

  it('calls a fully transparent image neutral', () => {
    expect(logoTone(pixels(100, [255, 255, 255, 0]))).toBe('neutral');
  });
});

describe('plateFor', () => {
  it('backs a light logo only on a light surface', () => {
    expect(plateFor('light', 'light')).toBe('dark');
    expect(plateFor('light', 'dark')).toBeNull();
  });

  it('backs a dark logo only on a dark surface', () => {
    expect(plateFor('dark', 'dark')).toBe('light');
    expect(plateFor('dark', 'light')).toBeNull();
  });

  it('never backs a neutral logo', () => {
    expect(plateFor('neutral', 'light')).toBeNull();
    expect(plateFor('neutral', 'dark')).toBeNull();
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
});
