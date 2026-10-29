import { alpha, darken, type Theme } from '@mui/material/styles';

/** Darkest stop of the landing page, also its footer. Derived from the Host's sidebar colour. */
export const landingDeepest = (theme: Theme): string => darken(theme.palette.brand.sidebar, 0.35);

/** Top-bar background for the Host's image: a dark brand-token scrim keeps text legible over any
 *  picture. Shared by PublicNav, the Status header and the Branding preview so they cannot drift. */
export function topBarBackground(theme: Theme, image: string): string {
  const { brand } = theme.palette;
  return [
    `linear-gradient(180deg, ${alpha(landingDeepest(theme), 0.8)} 0%, ${alpha(brand.sidebar, 0.68)} 100%)`,
    `url("${image.replace(/"/g, '%22')}") center / cover no-repeat`,
  ].join(', ');
}

/** Background of the landing page's lawyer section: bold glows of the Host's accent, highlight
 *  and sidebar colours over the band colour, with a fine diagonal line texture. Every colour is
 *  a brand token, so a rebrand restyles it; the cards keep their own solid backgrounds on top. */
export function landingBandBackground(theme: Theme): string {
  const { brand, primary, mode } = theme.palette;
  const dark = mode === 'dark';
  const gold = brand?.gold ?? theme.palette.secondary.main;
  const sidebar = brand?.sidebar ?? primary.dark;
  return [
    `repeating-linear-gradient(135deg, ${alpha(primary.main, dark ? 0.06 : 0.045)} 0 1px, transparent 1px 18px)`,
    `radial-gradient(55% 60% at 0% 0%, ${alpha(primary.main, dark ? 0.34 : 0.26)}, transparent 70%)`,
    `radial-gradient(50% 55% at 100% 100%, ${alpha(gold, dark ? 0.3 : 0.32)}, transparent 70%)`,
    `radial-gradient(40% 45% at 100% 0%, ${alpha(sidebar, dark ? 0.32 : 0.16)}, transparent 70%)`,
    brand?.band ?? theme.palette.background.default,
  ].join(', ');
}
