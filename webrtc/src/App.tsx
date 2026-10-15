import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Box, Button, Container, InputAdornment, MenuItem, TextField, Typography, useTheme, alpha, darken } from '@mui/material';
import SearchIcon from '@mui/icons-material/Search';
import api from './components/Utils/apiClient';
import LawyerShowcase from './components/Client/Lawyers/LawyerShowcase';
import PublicNav from './components/Misc/PublicNav';
import Logomark from './components/Misc/Logomark';
import StatusLink from './components/Status/StatusLink';
import { useBrandingState, useProductName } from './components/States/BrandingState';
import { usePracticeAreas } from './components/Utils/practiceAreas';

// Below this height the page scrolls rather than squeezing the lawyer row.
const ONE_SCREEN = '@media (min-height: 600px) and (min-width: 600px)';

/** Landing page: redirects signed-in users by role; otherwise one screen, no scroll. Three bands:
 *  a hero in the Host's banner and colours, the lawyer listings, and a dark footer. */
function App() {
  const navigate = useNavigate();
  const theme = useTheme();
  const productName = useProductName();
  const welcomeLine = useBrandingState((s) => s.branding.welcome_line);
  const logo = useBrandingState((s) => s.branding.logo_data_url);
  const bannerHeadline = useBrandingState((s) => s.branding.banner_headline);
  const bannerImage = useBrandingState((s) => s.branding.banner_image_data_url);
  const [checking, setChecking] = useState(true);
  const [expanded, setExpanded] = useState(false);
  const [query, setQuery] = useState('');
  const [area, setArea] = useState('');
  const { areas } = usePracticeAreas();

  useEffect(() => {
    const checkSession = async () => {
      try {
        const resp = await api.get('/api/verify_bearer');
        const role = resp?.data?.role;
        // `replace`: a signed-in user only passes through this page. Pushed,
        // it stays one step back, and stepping back onto it redirects forward
        // again, so back could never leave the portal. Inside MIL - Offline
        // that trapped its close button too, which was `history.back()`.
        if (role === 'lawyer') navigate('/admin/dashboard', { replace: true });
        else navigate('/home', { replace: true });
      } catch {
        // no valid session — stay on landing page
      } finally {
        setChecking(false);
      }
    };
    checkSession();
  }, [navigate]);

  if (checking) return null;

  const { brand, primary } = theme.palette;
  const onDark = brand.onDark;
  const dim = alpha(onDark, 0.72);
  // Every stop derives from the Host's sidebar/accent tokens, so a rebrand restyles the page.
  const deepest = darken(brand.sidebar, 0.35);
  const heroBg = bannerImage
    ? // Dark brand-token scrim keeps the text legible over any uploaded picture.
      [
        `linear-gradient(180deg, ${alpha(deepest, 0.78)} 0%, ${alpha(brand.sidebar, 0.62)} 100%)`,
        `url("${bannerImage.replace(/"/g, '%22')}") center / cover no-repeat`,
      ].join(', ')
    : [
        `radial-gradient(120% 110% at 18% 0%, ${alpha(primary.main, 0.38)} 0%, transparent 60%)`,
        `radial-gradient(140% 120% at 20% 0%, ${brand.sidebar} 0%, ${darken(brand.sidebar, 0.12)} 55%, ${deepest} 100%)`,
      ].join(', ');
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
    <Box
      sx={{
        bgcolor: 'brand.desk',
        minHeight: '100dvh',
        display: 'flex',
        flexDirection: 'column',
        // Collapsed: exactly one screen. Expanded: the page may grow and scroll.
        [ONE_SCREEN]: expanded ? {} : { height: '100dvh', overflow: 'hidden' },
      }}
    >
      <Box component="header">
        <PublicNav />
      </Box>

      <Box component="main" sx={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
        <Box
          data-testid="landing-hero"
          sx={{
            flex: '1 1 auto',
            minHeight: 0,
            background: heroBg,
            color: onDark,
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'center',
            textAlign: 'center',
            px: 2,
            py: { xs: 4, md: 2 },
            // Last resort on short screens: the hero scrolls, the other bands are never clipped.
            overflowY: 'auto',
            position: 'relative',
            // Faint dot texture, faded toward the edges; decorative only.
            '&::before': {
              content: '""',
              position: 'absolute',
              inset: 0,
              pointerEvents: 'none',
              backgroundImage: `radial-gradient(${alpha(onDark, 0.09)} 1px, transparent 1px)`,
              backgroundSize: '22px 22px',
              maskImage: 'radial-gradient(70% 70% at 50% 45%, #000 0%, transparent 100%)',
              WebkitMaskImage: 'radial-gradient(70% 70% at 50% 45%, #000 0%, transparent 100%)',
            },
          }}
        >
          <Box sx={{ maxWidth: 720, mx: 'auto', position: 'relative' }}>
            {logo && (
              <Box
                component="img"
                src={logo}
                alt=""
                sx={{ display: 'block', mx: 'auto', mb: 1.5, maxHeight: { xs: 44, md: 52 }, maxWidth: 240, objectFit: 'contain' }}
              />
            )}
            <Typography
              variant="h1"
              sx={{ fontSize: 'clamp(2.2rem, 5.5vw, 3.6rem)', lineHeight: 1.05, letterSpacing: '-0.01em', color: onDark, mb: 1.25 }}
            >
              {bannerHeadline || productName}
            </Typography>
            <Box
              aria-hidden
              sx={{
                width: 72,
                height: 3,
                mx: 'auto',
                mb: 1.5,
                borderRadius: 2,
                background: `linear-gradient(90deg, transparent, ${brand.goldBright}, transparent)`,
              }}
            />
            {welcomeLine && (
              <Typography sx={{ fontSize: 'clamp(1.05rem, 2vw, 1.25rem)', color: dim, lineHeight: 1.5, mb: 0.5 }}>
                {welcomeLine}
              </Typography>
            )}
          </Box>
        </Box>

        <Box
          component="section"
          aria-labelledby="landing-lawyers"
          sx={{
            flex: '0 0 auto',
            bgcolor: 'brand.band',
            borderBottom: '1px solid',
            borderColor: 'divider',
            // Soft shadow where the hero ends, so the band reads as a separate layer.
            boxShadow: `inset 0 8px 12px -10px ${alpha(theme.palette.common.black, 0.25)}`,
            py: { xs: 2, md: 1.5 },
          }}
        >
          <Container maxWidth="lg">
            <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 1, mb: 0.5 }}>
              <Box sx={{ display: 'flex', alignItems: 'baseline', flexWrap: 'wrap', columnGap: 1.5, borderLeft: '3px solid', borderColor: 'brand.gold', pl: 1 }}>
                <Typography
                  id="landing-lawyers"
                  component="h2"
                  variant="overline"
                  sx={{ color: 'primary.main', fontSize: '0.8rem', lineHeight: 1.6 }}
                >
                  Verified lawyers
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  Log in to book a consultation
                </Typography>
              </Box>
              <Box sx={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 1, ml: 'auto' }}>
                <TextField
                  size="small"
                  type="search"
                  placeholder="Search lawyers"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  slotProps={{
                    htmlInput: { 'aria-label': 'Search lawyers', maxLength: 80 },
                    input: {
                      startAdornment: (
                        <InputAdornment position="start">
                          <SearchIcon fontSize="small" />
                        </InputAdornment>
                      ),
                    },
                  }}
                  sx={{ width: { xs: '100%', sm: 200 }, ...thinField }}
                />
                <TextField
                  select
                  size="small"
                  value={area}
                  onChange={(e) => setArea(e.target.value)}
                  slotProps={{ select: { displayEmpty: true, inputProps: { 'aria-label': 'Practice area' } } }}
                  sx={{ width: { xs: '100%', sm: 190 }, ...thinField }}
                >
                  <MenuItem value="">All practice areas</MenuItem>
                  {areas.map((a) => (
                    <MenuItem key={a} value={a}>
                      {a}
                    </MenuItem>
                  ))}
                </TextField>
                <Button
                  onClick={() => setExpanded((v) => !v)}
                  aria-expanded={expanded}
                  aria-controls="landing-lawyer-list"
                  sx={{ textTransform: 'none', fontWeight: 600, minHeight: 44 }}
                >
                  {expanded ? 'Show fewer' : 'Show all lawyers'}
                </Button>
              </Box>
            </Box>
            <LawyerShowcase expanded={expanded} id="landing-lawyer-list" query={query} area={area} />
          </Container>
        </Box>
      </Box>

      <Box component="footer" sx={{ bgcolor: deepest, color: dim, py: 0.5, flex: '0 0 auto' }}>
        <Container maxWidth="lg">
          <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', columnGap: 2.5 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, flexWrap: 'wrap' }}>
              <Logomark color={onDark} />
              <Typography variant="caption" sx={{ color: dim }}>
                © All rights reserved
              </Typography>
            </Box>
            <Box component="nav" aria-label="Footer" sx={{ display: 'flex', alignItems: 'center', gap: 1.5, flexWrap: 'wrap' }}>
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
    </Box>
  );
}

// Thin inputs so the filter row costs little of the one-screen height.
const thinField = {
  '& .MuiInputBase-root': { height: 36, fontSize: '0.875rem', bgcolor: 'background.paper', borderRadius: 999 },
  '& .MuiSelect-select': { py: 0.75 },
} as const;

export default App;
