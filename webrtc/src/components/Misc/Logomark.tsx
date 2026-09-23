import type { ElementType } from 'react';
import { Box, Typography } from '@mui/material';
import BalanceIcon from '@mui/icons-material/Balance';
import GavelIcon from '@mui/icons-material/Gavel';
import AccountBalanceIcon from '@mui/icons-material/AccountBalance';
import DescriptionIcon from '@mui/icons-material/Description';
import ShieldIcon from '@mui/icons-material/Shield';
import PolicyIcon from '@mui/icons-material/Policy';
import WorkspacesIcon from '@mui/icons-material/Workspaces';
import { useBrandingState } from '../States/BrandingState';

/** Keys must match `BRAND_ICON_KEYS` in `src-rust/.../structs/host_branding.rs`; the server
 *  only ever stores a key from that list, so an unknown one here means the two have drifted
 *  and we fall back rather than render nothing. */
const BRAND_ICONS: Record<string, ElementType> = {
  balance: BalanceIcon,
  gavel: GavelIcon,
  account_balance: AccountBalanceIcon,
  description: DescriptionIcon,
  shield: ShieldIcon,
  policy: PolicyIcon,
  workspaces: WorkspacesIcon,
};

/** Brand mark — icon (or uploaded logo) + wordmark, shown in the public landing nav and any
 *  page using that treatment. Reads Host branding, falling back to the built-in identity. */
export default function Logomark({ color }: { color: string }) {
  const branding = useBrandingState((s) => s.branding);
  // The unbranded wordmark has always been set as two words; keep that exact rendering rather
  // than deriving "AUTODRAFTER" from the default name.
  const name = branding.product_name ? branding.product_name.toUpperCase() : 'AUTO DRAFTER';
  const Icon = BRAND_ICONS[branding.icon_key ?? ''] ?? BalanceIcon;

  return (
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
      {branding.logo_data_url ? (
        // An uploaded logo wins over the icon. Height-constrained rather than cropped so a
        // wide wordmark stays legible next to the text.
        <Box
          component="img"
          src={branding.logo_data_url}
          alt=""
          sx={{ height: 28, maxWidth: 120, objectFit: 'contain', display: 'block' }}
        />
      ) : (
        <Icon sx={{ color, fontSize: 28 }} />
      )}
      <Typography sx={{ fontFamily: '"Cormorant Garamond", serif', fontWeight: 700, fontSize: '1.25rem', color, letterSpacing: '0.02em' }}>
        {name}
      </Typography>
    </Box>
  );
}
