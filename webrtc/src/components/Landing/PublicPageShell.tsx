import type { ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Box, Button, Container, Paper, Typography, type ContainerProps } from '@mui/material';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import PublicNav from '../Misc/PublicNav';
import PublicFooter from './PublicFooter';
import { landingBandBackground } from './landingHero';

/** Back to wherever the visitor came from; home when the page was opened directly. */
export function BackButton() {
  const navigate = useNavigate();
  // React Router gives the first history entry the key "default".
  const hasHistory = useLocation().key !== 'default';
  return (
    <Button
      startIcon={<ArrowBackIcon />}
      onClick={() => (hasHistory ? navigate(-1) : navigate('/'))}
      sx={{ textTransform: 'none', fontWeight: 600, minHeight: 44, px: 1.5, mb: 1.5, borderRadius: 999, bgcolor: 'background.paper', color: 'text.primary', border: '1px solid', borderColor: 'divider', '&:hover': { bgcolor: 'background.paper', borderColor: 'primary.main' } }}
    >
      Back
    </Button>
  );
}

/**
 * Page chrome for the public text pages (About, Privacy, Status): the landing page's nav, its
 * brand-colour band, and its dark footer, with the content on a solid card in a capped column.
 */
export default function PublicPageShell({
  eyebrow,
  title,
  subtitle,
  maxWidth = 'md',
  children,
}: {
  eyebrow: string;
  title: string;
  subtitle?: ReactNode;
  maxWidth?: ContainerProps['maxWidth'];
  children: ReactNode;
}) {
  return (
    <Box sx={{ minHeight: '100dvh', display: 'flex', flexDirection: 'column', bgcolor: 'brand.desk' }}>
      <Box component="header">
        <PublicNav />
      </Box>
      <Box
        component="main"
        sx={{ flex: '1 0 auto', background: (t) => landingBandBackground(t), py: { xs: 2.5, md: 5 } }}
      >
        <Container maxWidth={maxWidth}>
          <BackButton />
          <Paper variant="outlined" sx={{ p: { xs: 2.5, md: 5 }, borderRadius: 3, bgcolor: 'background.paper' }}>
            <Box sx={{ borderLeft: '3px solid', borderColor: 'brand.gold', pl: 1.25, mb: 2.5 }}>
              <Typography variant="overline" sx={{ color: 'primary.main', fontSize: '0.8rem', lineHeight: 1.6 }}>
                {eyebrow}
              </Typography>
              <Typography component="h1" variant="h3" sx={{ fontSize: { xs: '2.1rem', md: '2.75rem' }, lineHeight: 1.1 }}>
                {title}
              </Typography>
              {subtitle && (
                <Typography color="text.secondary" sx={{ mt: 1 }}>
                  {subtitle}
                </Typography>
              )}
            </Box>
            {children}
          </Paper>
        </Container>
      </Box>
      <PublicFooter />
    </Box>
  );
}
