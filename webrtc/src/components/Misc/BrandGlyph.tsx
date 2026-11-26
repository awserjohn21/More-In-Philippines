import type { ElementType } from 'react';
import BalanceIcon from '@mui/icons-material/Balance';
import GavelIcon from '@mui/icons-material/Gavel';
import AccountBalanceIcon from '@mui/icons-material/AccountBalance';
import DescriptionIcon from '@mui/icons-material/Description';
import ShieldIcon from '@mui/icons-material/Shield';
import PolicyIcon from '@mui/icons-material/Policy';
import WorkspacesIcon from '@mui/icons-material/Workspaces';
import BrandMark from './BrandMark';
import BrandLogoImage from './BrandLogoImage';
import { BrandIconMask } from './BrandIconTile';
import { useTheme } from '@mui/material/styles';
import { resolveIconInk } from '../Utils/brandIcon';
import type { Surface } from './logoContrast';
import { useBrandingState, type HostBranding } from '../States/BrandingState';

/** Keys must match `BRAND_ICON_KEYS` in `src-rust/.../structs/host_branding.rs`. An unknown
 *  key means the two have drifted, so it falls back rather than rendering nothing. */
const BRAND_ICONS: Record<string, ElementType> = {
  balance: BalanceIcon,
  gavel: GavelIcon,
  account_balance: AccountBalanceIcon,
  description: DescriptionIcon,
  shield: ShieldIcon,
  policy: PolicyIcon,
  workspaces: WorkspacesIcon,
};

type GlyphBranding = Pick<
  HostBranding,
  'icon_key' | 'logo_data_url' | 'logo_kind' | 'icon_ink_light' | 'icon_ink_dark' | 'org_icon_data_url' | 'org_icon_everywhere'
>;

/**
 * The instance's mark: an uploaded logo if there is one, otherwise the chosen icon.
 *
 * One component because the choice is one choice — every surface that shows a mark resolves it
 * identically, and four hardcoded `<BalanceIcon/>`s across the top bars could not follow a
 * rebrand at all. The Branding page's preview draws this same view with unsaved values, so what
 * a Host sees there is what the app will show.
 */
export function BrandGlyphView({
  branding,
  size = 22,
  color,
  surface,
  maxWidth = size * 5,
}: {
  branding: GlyphBranding;
  size?: number;
  color?: string;
  /** What the mark sits on when it is not the theme's page colour, e.g. a dark top bar. */
  surface?: Surface;
  maxWidth?: number;
}) {
  const theme = useTheme();
  // BrandMark, not BalanceIcon: the product's own mark is what an unbranded instance shows.
  const Icon = BRAND_ICONS[branding.icon_key ?? ''] ?? BrandMark;

  if (branding.org_icon_everywhere && branding.org_icon_data_url) {
    // As uploaded, never recoloured: the Host made it to carry its own background or wordmark.
    return <BrandLogoImage src={branding.org_icon_data_url} height={size} maxWidth={maxWidth} surface={surface} />;
  }
  // The Host's per-mode icon colour is what makes "recolour" mean something in the app too. A
  // plain transparent logo uses it as well, wherever it would vanish as uploaded.
  const mode = surface ?? theme.palette.mode;
  const ground = surface ? (surface === 'dark' ? '#111827' : '#ffffff') : theme.palette.background.default;
  const ink = resolveIconInk(mode === 'dark' ? branding.icon_ink_dark : branding.icon_ink_light, ground, theme);
  if (branding.logo_data_url && branding.logo_kind === 'icon') {
    return <BrandIconMask src={branding.logo_data_url} size={size} color={ink} testId="brand-glyph-icon" />;
  }
  if (branding.logo_data_url) {
    // Height-bound, not cropped: a wide wordmark stays legible beside the text. The cap on
    // width stops an extreme aspect ratio from pushing the rest of the bar off-screen.
    return <BrandLogoImage src={branding.logo_data_url} height={size} maxWidth={maxWidth} surface={surface} ink={ink} />;
  }
  return <Icon sx={{ fontSize: size, color, flexShrink: 0 }} />;
}

export default function BrandGlyph(props: Omit<Parameters<typeof BrandGlyphView>[0], 'branding'>) {
  const branding = useBrandingState((s) => s.branding);
  return <BrandGlyphView branding={branding} {...props} />;
}
