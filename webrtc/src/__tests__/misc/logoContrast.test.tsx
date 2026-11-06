import { render, screen, waitFor } from '@testing-library/react';

import { needsDarkPlate } from '../../components/Misc/logoContrast';
import BrandLogoImage from '../../components/Misc/BrandLogoImage';

jest.mock('../../components/Misc/logoContrast', () => {
  const actual = jest.requireActual('../../components/Misc/logoContrast');
  return { ...actual, measureLogo: jest.fn((src: string) => Promise.resolve(src.includes('white'))) };
});

/** RGBA pixels: `n` copies of one colour. */
const pixels = (n: number, rgba: [number, number, number, number]) =>
  new Uint8ClampedArray(Array.from({ length: n }, () => rgba).flat());

describe('needsDarkPlate', () => {
  it('wants a plate for a white logo on transparency', () => {
    const p = new Uint8ClampedArray([...pixels(50, [255, 255, 255, 255]), ...pixels(50, [0, 0, 0, 0])]);
    expect(needsDarkPlate(p)).toBe(true);
  });

  it('wants none for a dark logo', () => {
    expect(needsDarkPlate(pixels(100, [20, 30, 60, 255]))).toBe(false);
  });

  it('wants none for a coloured logo with some white', () => {
    const p = new Uint8ClampedArray([...pixels(30, [255, 255, 255, 255]), ...pixels(70, [200, 30, 30, 255])]);
    expect(needsDarkPlate(p)).toBe(false);
  });

  it('wants none for a fully transparent image', () => {
    expect(needsDarkPlate(pixels(100, [255, 255, 255, 0]))).toBe(false);
  });
});

describe('BrandLogoImage', () => {
  it('puts a light logo on a dark plate', async () => {
    render(<BrandLogoImage src="data:white-logo" height={24} />);
    await waitFor(() => expect(screen.getByTestId('logo-plate')).toBeInTheDocument());
  });

  it('shows a dark logo as is', async () => {
    render(<BrandLogoImage src="data:navy-logo" height={24} />);
    await waitFor(() => expect(document.querySelector('img')).toBeInTheDocument());
    expect(screen.queryByTestId('logo-plate')).not.toBeInTheDocument();
  });
});
