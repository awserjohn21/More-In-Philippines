import { Box, Typography } from '@mui/material';
import BrandGlyph from './BrandGlyph';
import { useProductName, DEFAULT_PRODUCT_NAME } from '../States/BrandingState';

/** Brand mark — glyph + wordmark, for the public landing nav and any page using that
 *  treatment. The mark itself is `BrandGlyph`, so this and the portal top bars can never
 *  disagree about what the instance looks like. */
export default function Logomark({ color }: { color: string }) {
  const name = useProductName();
  // The unbranded wordmark has always been set as two words; keep that exact rendering rather
  // than deriving "AUTODRAFTER" from the default name.
  const display = name === DEFAULT_PRODUCT_NAME ? 'AUTO DRAFTER' : name.toUpperCase();

  return (
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
      <BrandGlyph size={28} color={color} />
      <Typography sx={{ fontFamily: '"Cormorant Garamond", serif', fontWeight: 700, fontSize: '1.25rem', color, letterSpacing: '0.02em' }}>
        {display}
      </Typography>
    </Box>
  );
}
