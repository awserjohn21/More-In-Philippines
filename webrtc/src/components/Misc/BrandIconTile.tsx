// The organization's icon on its brand-colour tile: how it looks outside the app, on the relay
// picture, in the mobile app and on stamped documents. The Branding page shows it so the Host can
// choose that look. A tile that is blank or hard to read starts here.
// This runs in the Branding preview whenever an uploaded icon is open.

import { Box } from '@mui/material';
import { useTheme, type Theme } from '@mui/material/styles';
import { resolveIconInk, type IconInkToken } from '../Utils/brandIcon';

interface Props {
  src: string;
  size: number;
  /** The tile colour, already resolved: a dark-mode shade comes from the dark theme. */
  bg: string;
  /** The icon's own colour; `null` is white or black by contrast with the tile. */
  inkToken: IconInkToken | null;
  /** The preview can draw with a theme other than the one around it. */
  theme?: Theme;
}

export default function BrandIconTile({ src, size, bg, inkToken, theme }: Props) {
  const current = useTheme();
  const resolved = theme ?? current;
  const mask = `url("${src}")`;
  return (
    <Box
      data-testid="brand-icon-tile"
      aria-hidden
      sx={{
        width: size,
        height: size,
        borderRadius: `${Math.round(size * 0.22)}px`,
        bgcolor: bg,
        display: 'grid',
        placeItems: 'center',
        flexShrink: 0,
      }}
    >
      {/* A mask, not an <img>: only the icon's shape is used, so its own colours cannot show. */}
      <Box
        data-testid="brand-icon-ink"
        sx={{
          width: '64%',
          height: '64%',
          bgcolor: resolveIconInk(inkToken, bg, resolved),
          WebkitMaskImage: mask,
          maskImage: mask,
          WebkitMaskRepeat: 'no-repeat',
          maskRepeat: 'no-repeat',
          WebkitMaskPosition: 'center',
          maskPosition: 'center',
          WebkitMaskSize: 'contain',
          maskSize: 'contain',
        }}
      />
    </Box>
  );
}
