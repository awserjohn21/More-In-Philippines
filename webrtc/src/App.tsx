import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Box, Button, Chip, Container, InputAdornment, TextField, Typography, useMediaQuery, useTheme, alpha } from '@mui/material';
import SearchIcon from '@mui/icons-material/Search';
import FilterListIcon from '@mui/icons-material/FilterList';
import api from './components/Utils/apiClient';
import LawyerShowcase from './components/Client/Lawyers/LawyerShowcase';
import PublicNav from './components/Misc/PublicNav';
import Logomark from './components/Misc/Logomark';
import StatusLink from './components/Status/StatusLink';
import { usePracticeAreas } from './components/Utils/practiceAreas';
import { landingBandBackground, landingDeepest } from './components/Landing/landingHero';
import { LandingMascot, LandingPromos, PracticeAreaTiles } from './components/Landing/LandingExtras';
import type { Lawyer } from './components/Client/Lawyers/LawyerCard';
import AndroidIcon from '@mui/icons-material/Android';
import { ANDROID_APP_URL } from './config/androidApp';

// Android's own brand green, so the badge reads as "Android" before the words do.
const ANDROID_GREEN = '#3DDC84';

// Below this height the page scrolls rather than squeezing the lawyer row.
const ONE_SCREEN = '@media (min-height: 600px) and (min-width: 600px)';

/** Landing page: redirects signed-in users by role; otherwise one screen, no scroll. Bands:
 *  the top bar (carries the Host's image), the lawyer listings, and a dark footer. */
function App() {
  const navigate = useNavigate();
  const theme = useTheme();
  const [checking, setChecking] = useState(true);
  const [query, setQuery] = useState('');
  const [area, setArea] = useState('');
  const [filterOpen, setFilterOpen] = useState(false);
  const [lawyers, setLawyers] = useState<Lawyer[]>([]);
  // Large screens keep the promos in a sticky side column; smaller ones put them above the list.
  const sideColumn = useMediaQuery(theme.breakpoints.up('lg'));
  // From tablet width up the lawyer section fits the screen and pages; a phone scrolls instead.
  const fitScreen = useMediaQuery(theme.breakpoints.up('md'));
  const { areas } = usePracticeAreas();

  useEffect(() => {
    const checkSession = async () => {
      try {
        const resp = await api.get('/api/verify_bearer');
        const role = resp?.data?.role;
        // `replace`: a signed-in user only passes through this page. Pushed,
        // it stays one step back, and stepping back onto it redirects forward
        // again, so back could never leave the portal. Inside MoreInLaw - Offline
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

  const pickArea = (a: string) => {
    setArea(a);
    setFilterOpen(false);
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    document.getElementById('landing-lawyer-list')?.scrollIntoView?.({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
  };

  if (checking) return null;

  const { brand } = theme.palette;
  const onDark = brand.onDark;
  const dim = alpha(onDark, 0.72);
  // Every stop derives from the Host's sidebar/accent tokens, so a rebrand restyles the page.
  const deepest = landingDeepest(theme);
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
        // Exactly one screen; the lawyer section scrolls inside it and pages the list.
        [ONE_SCREEN]: { height: '100dvh', overflow: 'hidden' },
      }}
    >
      <Box component="header">
        <PublicNav />
      </Box>

      <Box component="main" sx={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
        <Box
          component="section"
          aria-labelledby="landing-lawyers"
          sx={{
            // Takes the space the bar leaves. From tablet width up everything inside is
            // height-bounded so the list can count the rows that fit; a phone scrolls here.
            flex: '1 1 auto',
            minHeight: 0,
            overflowY: fitScreen ? 'hidden' : 'auto',
            display: 'flex',
            flexDirection: 'column',
            // Vibrant brand-colour glows and a fine line texture; the cards stay solid on top.
            background: (t) => landingBandBackground(t),
            borderBottom: '1px solid',
            borderColor: 'divider',
            py: { xs: 1.5, md: 1.5 },
          }}
        >
          <Container maxWidth="xl" sx={{ flex: '1 1 auto', minHeight: 0, display: 'flex', flexDirection: 'column' }}>
            <Box
              sx={{
                display: 'grid',
                gap: 3,
                gridTemplateColumns: sideColumn ? 'minmax(0, 1fr) 320px' : '1fr',
                gridTemplateRows: fitScreen ? 'minmax(0, 1fr)' : undefined,
                flex: '1 1 auto',
                minHeight: 0,
              }}
            >
              <Box sx={{ minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
                {/* Phone: title, then one full-width row of search and Filter. */}
                <Box
                  sx={{
                    display: 'flex',
                    flexDirection: { xs: 'column', md: 'row' },
                    alignItems: { xs: 'stretch', md: 'center' },
                    justifyContent: 'space-between',
                    flexWrap: { md: 'wrap' },
                    gap: 1,
                    mb: { xs: 1, md: 0.5 },
                  }}
                >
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
                  <Box sx={{ display: 'flex', alignItems: 'center', flexWrap: { xs: 'nowrap', md: 'wrap' }, gap: 1, ml: { md: 'auto' } }}>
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
                      sx={{ flex: { xs: '1 1 auto', md: '0 0 200px' }, minWidth: 0, ...thinField }}
                    />
                    <Button
                      onClick={() => setFilterOpen((v) => !v)}
                      aria-expanded={filterOpen}
                      aria-controls="landing-area-filter"
                      startIcon={<FilterListIcon />}
                      endIcon={
                        area && !filterOpen ? (
                          <Box
                            component="span"
                            role="button"
                            aria-label="Clear practice area filter"
                            onClick={(e) => { e.stopPropagation(); setArea(''); }}
                            sx={{ display: 'inline-flex', fontSize: '1.1rem', lineHeight: 1, px: 0.5 }}
                          >
                            ×
                          </Box>
                        ) : undefined
                      }
                      sx={{ textTransform: 'none', fontWeight: 600, minHeight: 44, flexShrink: 0, maxWidth: { xs: '55%', md: 'none' } }}
                    >
                      <Box component="span" sx={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {area ? `Filter: ${area}` : 'Filter'}
                      </Box>
                    </Button>
                  </Box>
                </Box>
                {filterOpen && (
                  <Box
                    id="landing-area-filter"
                    role="group"
                    aria-label="Practice area"
                    // One swipeable row on a phone, so the chips never push the list down.
                    sx={{ display: 'flex', flexWrap: { xs: 'nowrap', md: 'wrap' }, overflowX: { xs: 'auto', md: 'visible' }, gap: 0.75, mb: 1, pb: { xs: 0.5, md: 0 } }}
                  >
                    <Chip label="All" size="small" color={area ? 'default' : 'primary'} onClick={() => setArea('')} aria-pressed={!area} />
                    {areas.map((a) => (
                      <Chip
                        key={a}
                        label={a}
                        size="small"
                        color={area === a ? 'primary' : 'default'}
                        aria-pressed={area === a}
                        onClick={() => setArea(area === a ? '' : a)}
                      />
                    ))}
                  </Box>
                )}
                {fitScreen && !sideColumn && (
                  <Box sx={{ mt: 1, mb: 2 }}>
                    <LandingPromos layout="strip" />
                  </Box>
                )}
                <LawyerShowcase id="landing-lawyer-list" query={query} area={area} onLawyers={setLawyers} fitHeight={fitScreen} />
                {/* Phone: the list first, then one "Get started" card; Filter covers practice areas. */}
                {!fitScreen && (
                  <Box sx={{ mt: 2.5 }}>
                    <LandingPromos layout="stack" />
                  </Box>
                )}
              </Box>
              {sideColumn && (
                // Scrolls by itself on an unusually short screen, so it never pushes the page.
                <Box
                  component="aside"
                  aria-label="Pro Bono, joining and practice areas"
                  sx={{ minHeight: 0, overflowY: 'auto', pt: 1, pr: 0.5, display: 'flex', flexDirection: 'column' }}
                >
                  <LandingPromos layout="stack" />
                  <PracticeAreaTiles lawyers={lawyers} onPickArea={pickArea} />
                  <LandingMascot />
                </Box>
              )}
            </Box>
          </Container>
        </Box>
      </Box>

      <Box component="footer" sx={{ bgcolor: deepest, color: dim, flex: '0 0 auto', pt: { xs: 2.5, md: 1.25 }, pb: { xs: 1, md: 1.25 } }}>
        <Container maxWidth="lg">
          <Box
            sx={{
              display: 'grid',
              alignItems: 'center',
              // Phones stack brand, badge and links; from md the badge sits centred between them,
              // and the equal outer columns keep it centred whatever the brand and links measure.
              gridTemplateColumns: { xs: '1fr', md: '1fr auto 1fr' },
              rowGap: 2,
              columnGap: 3,
            }}
          >
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, flexWrap: 'wrap' }}>
              <Logomark color={onDark} />
              <Typography variant="caption" sx={{ color: dim }}>
                © All rights reserved
              </Typography>
            </Box>
            <Box
              sx={{
                justifySelf: { xs: 'start', md: 'center' },
                display: 'flex',
                flexDirection: 'column',
                alignItems: { xs: 'flex-start', md: 'center' },
                gap: 0.75,
              }}
            >
            <Button
              component="a"
              href={ANDROID_APP_URL}
              aria-describedby="android-download-note"
              // Drive answers a request carrying a Referer with its "too large to scan for viruses"
              // page instead of the file; without one the download starts at once.
              referrerPolicy="no-referrer"
              // The outline marks focus; the pulsing focus ripple turns the black badge a muddy grey.
              disableFocusRipple
              sx={{
                minHeight: { xs: 52, md: 46 },
                pl: 1.75,
                pr: 2.25,
                py: 0.5,
                gap: 1.25,
                borderRadius: '14px',
                textTransform: 'none',
                textAlign: 'left',
                color: '#fff',
                bgcolor: '#000',
                // The footer is nearly black itself; a lighter edge keeps the badge from sinking into it.
                border: `1px solid ${alpha(onDark, 0.4)}`,
                transition: 'transform 160ms ease, border-color 160ms ease',
                '&:hover': { bgcolor: '#000', borderColor: ANDROID_GREEN, transform: 'translateY(-1px)' },
                '&.Mui-focusVisible': focusOnDark,
                '@media (prefers-reduced-motion: reduce)': { transition: 'none', '&:hover': { transform: 'none' } },
              }}
            >
              <AndroidIcon sx={{ fontSize: { xs: 30, md: 26 }, color: ANDROID_GREEN }} />
              <Box component="span" sx={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                <Box
                  component="span"
                  sx={{ fontSize: '0.62rem', fontWeight: 500, lineHeight: 1, letterSpacing: '0.1em', textTransform: 'uppercase', opacity: 0.8 }}
                >
                  Get the
                </Box>{' '}
                <Box component="span" sx={{ fontSize: { xs: '1.125rem', md: '1rem' }, fontWeight: 600, lineHeight: 1.1, letterSpacing: '-0.005em' }}>
                  Android app
                </Box>
              </Box>
            </Button>
            {/* Chrome asks before saving any APK and no site can turn that off; saying so keeps its
                "File might be harmful" prompt from looking like a failure. */}
            <Typography id="android-download-note" variant="caption" sx={{ color: dim, fontSize: '0.72rem', lineHeight: 1.3 }}>
              {'Your browser may ask you to confirm. Tap "Download anyway".'}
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
                // Each link is a 44px touch target with its text centred in it. Pulling the row out to the
                // text edges lines it up with the logo, and on phones pulling it up evens the gap below
                // the badge with the gap above it.
                mx: -0.5,
                mt: { xs: -1.5, md: 0 },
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
    </Box>
  );
}

// Thin inputs so the filter row costs little of the one-screen height.
const thinField = {
  '& .MuiInputBase-root': { height: 36, fontSize: '0.875rem', bgcolor: 'background.paper', borderRadius: 999 },
  '& .MuiSelect-select': { py: 0.75 },
} as const;

export default App;
