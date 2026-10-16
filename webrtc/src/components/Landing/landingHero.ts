import { alpha, darken, type Theme } from '@mui/material/styles';

/** Darkest stop of the landing page, also its footer. Derived from the Host's sidebar colour. */
export const landingDeepest = (theme: Theme): string => darken(theme.palette.brand.sidebar, 0.35);

/** The landing hero's background. Shared with the Branding preview so the two cannot drift. */
export function landingHeroBackground(theme: Theme, bannerImage: string | null): string {
  const { brand, primary } = theme.palette;
  const deepest = landingDeepest(theme);
  return bannerImage
    ? // Dark brand-token scrim keeps the text legible over any uploaded picture.
      [
        `linear-gradient(180deg, ${alpha(deepest, 0.78)} 0%, ${alpha(brand.sidebar, 0.62)} 100%)`,
        `url("${bannerImage.replace(/"/g, '%22')}") center / cover no-repeat`,
      ].join(', ')
    : [
        `radial-gradient(120% 110% at 18% 0%, ${alpha(primary.main, 0.38)} 0%, transparent 60%)`,
        `radial-gradient(140% 120% at 20% 0%, ${brand.sidebar} 0%, ${darken(brand.sidebar, 0.12)} 55%, ${deepest} 100%)`,
      ].join(', ');
}
