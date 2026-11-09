import { Box, Typography } from '@mui/material';
import BrandGlyph from './BrandGlyph';
import type { Surface } from './logoContrast';
import { useProductName } from '../States/BrandingState';

/** Brand mark — glyph + wordmark, for the public landing nav and any page using that
 *  treatment. The mark itself is `BrandGlyph`, so this and the portal top bars can never
 *  disagree about what the instance looks like. */
export default function Logomark({ color, surface }: { color: string; surface?: Surface }) {
  // The instance's own name, as the Host wrote it ("MoreInLaw" when unset).
  const name = useProductName();

  return (
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
      <BrandGlyph size={28} color={color} surface={surface} />
      <Typography sx={{ fontFamily: '"Cormorant Garamond", serif', fontWeight: 700, fontSize: '1.25rem', color, letterSpacing: '0.02em' }}>
        {name}
      </Typography>
    </Box>
  );
}
