import { Box, Container, Typography, useTheme, alpha } from '@mui/material';
import Logomark from '../Misc/Logomark';
import StatusLink from '../Status/StatusLink';
import { ANDROID_FOOTER_NOTICE } from '../../config/androidApp';
import { landingDeepest } from './landingHero';

/** The landing page's dark footer, shared by the public pages so they end the same way. */
export default function PublicFooter() {
  const theme = useTheme();
  const { brand } = theme.palette;
  const onDark = brand.onDark;
  const dim = alpha(onDark, 0.72);
  const focusOnDark = { outline: `2px solid ${onDark}`, outlineOffset: 2 };
  const footerLink = {
    color: dim,
    textDecoration: 'underline',
    textUnderlineOffset: 3,
    display: 'inline-flex',
    alignItems: 'center',
    minHeight: 44,
    px: 0.5,
    fontSize: '0.8rem',
    '&:hover': { color: brand.goldBright },
    '&:focus-visible': { ...focusOnDark, color: brand.goldBright },
  };

  return (
    <Box component="footer" sx={{ bgcolor: landingDeepest(theme), color: dim, flex: '0 0 auto', pt: { xs: 2.5, md: 1.25 }, pb: { xs: 1, md: 1.25 } }}>
      <Container maxWidth="lg">
        <Box
          sx={{
            display: 'grid',
            alignItems: 'center',
            // Phones stack brand and links; from md they share one row.
            gridTemplateColumns: { xs: '1fr', md: 'auto 1fr' },
            rowGap: 1,
            columnGap: 3,
          }}
        >
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, flexWrap: 'wrap' }}>
            <Logomark color={onDark} surface="dark" />
            <Typography variant="caption" sx={{ color: dim }}>
              © All rights reserved
            </Typography>
            <Typography variant="caption" sx={{ color: dim }}>
              {ANDROID_FOOTER_NOTICE}
            </Typography>
          </Box>
          <Box
            component="nav"
            aria-label="Footer"
            sx={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: { xs: 'flex-start', md: 'flex-end' },
              gap: 1.5,
              flexWrap: 'wrap',
              // Each link is a 44px touch target with its text centred in it; pulling the row out to
              // the text edges lines it up with the logo.
              mx: -0.5,
            }}
          >
            <Typography component="a" href="/about" sx={footerLink}>
              About
            </Typography>
            <Typography component="a" href="/privacy" sx={footerLink}>
              Privacy
            </Typography>
            <Box
              sx={{
                '& button': { minHeight: 44, px: 0.5, fontSize: '0.8rem', textDecoration: 'underline', textUnderlineOffset: '3px' },
                '& button:hover': { color: `${brand.goldBright} !important` },
                '& button.Mui-focusVisible': { ...focusOnDark, color: brand.goldBright },
              }}
            >
              <StatusLink color={dim} />
            </Box>
          </Box>
        </Box>
      </Container>
    </Box>
  );
}
