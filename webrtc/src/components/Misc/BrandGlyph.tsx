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
import type { Surface } from './logoContrast';
import { useBrandingState } from '../States/BrandingState';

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

/**
 * The instance's mark: an uploaded logo if there is one, otherwise the chosen icon.
 *
 * One component because the choice is one choice — every surface that shows a mark resolves it
 * identically, and four hardcoded `<BalanceIcon/>`s across the top bars could not follow a
 * rebrand at all.
 */
export default function BrandGlyph({
  size = 22,
  color,
  surface,
}: {
  size?: number;
  color?: string;
  /** What the mark sits on when it is not the theme's page colour, e.g. a dark top bar. */
  surface?: Surface;
}) {
  const branding = useBrandingState((s) => s.branding);
  // BrandMark, not BalanceIcon: the product's own mark is what an unbranded instance shows.
  const Icon = BRAND_ICONS[branding.icon_key ?? ''] ?? BrandMark;

  if (branding.logo_data_url) {
    // Height-bound, not cropped: a wide wordmark stays legible beside the text. The cap on
    // width stops an extreme aspect ratio from pushing the rest of the bar off-screen.
    return <BrandLogoImage src={branding.logo_data_url} height={size} maxWidth={size * 5} surface={surface} />;
  }
  return <Icon sx={{ fontSize: size, color, flexShrink: 0 }} />;
}
