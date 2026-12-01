// The organization's icon on its brand-colour tile: how it looks outside the app, on the relay
// picture, in the mobile app and on stamped documents. The Branding page shows it so the Host can
// choose that look. A tile that is blank or hard to read starts here.
// This runs in the Branding preview whenever an uploaded icon is open.

import { Box } from '@mui/material';
import { useTheme, type Theme } from '@mui/material/styles';
import { resolveIconInk, type IconInkToken } from '../Utils/brandIcon';

/** Just the icon's shape in one colour. A mask, not an <img>: only the shape is used, so the
 *  file's own colours cannot show. */
export function BrandIconMask({ src, size, color, testId }: {
  src: string;
  size: number | string;
  color: string;
  testId?: string;
}) {
  const mask = `url("${src}")`;
  return (
    <Box
      aria-hidden
      data-testid={testId}
      sx={{
        width: size,
        height: size,
        flexShrink: 0,
        bgcolor: color,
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
  );
}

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
      <BrandIconMask src={src} size="64%" color={resolveIconInk(inkToken, bg, resolved)} testId="brand-icon-ink" />
    </Box>
  );
}
