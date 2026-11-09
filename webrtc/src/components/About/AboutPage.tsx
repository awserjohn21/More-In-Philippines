import { useMemo, useState } from 'react';
import { Box, Button, Collapse, Divider, Link, TextField, Typography } from '@mui/material';
import VerifiedUserOutlinedIcon from '@mui/icons-material/VerifiedUserOutlined';
import VideoCameraFrontOutlinedIcon from '@mui/icons-material/VideoCameraFrontOutlined';
import LockOutlinedIcon from '@mui/icons-material/LockOutlined';
import VolunteerActivismOutlinedIcon from '@mui/icons-material/VolunteerActivismOutlined';
import { ANDROID_ROBOT_CC_NOTICE, ANDROID_TRADEMARK_NOTICE } from '../../config/androidApp';
import { notices, texts, projectLicense } from 'virtual:oss-notices';
import PublicPageShell from '../Landing/PublicPageShell';
import { useBrandingState, useProductName } from '../States/BrandingState';
import BrandLogoImage from '../Misc/BrandLogoImage';

const SOFTWARE = 'MoreInLaw';

// Keep each line true of what the app does; the privacy notice holds the precise wording.
const FEATURES = [
  {
    icon: <VerifiedUserOutlinedIcon />,
    title: 'Verified lawyers',
    text: 'Every lawyer listed has been checked before they can take bookings. Browse by practice area and see who fits.',
  },
  {
    icon: <VideoCameraFrontOutlinedIcon />,
    title: 'Consultations online',
    text: 'Book a time, then meet by video and work on documents together in the same session.',
  },
  {
    icon: <LockOutlinedIcon />,
    title: 'Private by design',
    text: 'Chat with your lawyer is end-to-end encrypted, calls are not recorded by the service, and there are no passwords to leak.',
  },
  {
    icon: <VolunteerActivismOutlinedIcon />,
    title: 'Pro Bono help',
    text: 'If you cannot afford a lawyer, apply for free legal assistance. A lawyer reviews your application.',
  },
];

/** A collapsible licence text; the text is only mounted while open, which keeps ~hundreds of rows cheap. */
function Disclosure({ label, text, id }: { label: string; text: string; id: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        size="small"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-controls={id}
        sx={{ textTransform: 'none', px: 0.5 }}
      >
        {open ? 'Hide' : 'Show'} {label}
      </Button>
      <Collapse in={open} unmountOnExit>
        <Box
          id={id}
          component="pre"
          tabIndex={0}
          sx={{
            m: 0,
            mt: 1,
            p: 1.5,
            maxHeight: 320,
            overflow: 'auto',
            whiteSpace: 'pre-wrap',
            wordBreak: 'break-word',
            fontSize: '0.78rem',
            bgcolor: 'action.hover',
            borderRadius: 1,
          }}
        >
          {text}
        </Box>
      </Collapse>
    </>
  );
}

/** Public `/about`: who runs this site, the licence of the software, and third-party notices. */
export default function AboutPage() {
  const productName = useProductName();
  const logo = useBrandingState((s) => s.branding.logo_data_url);
  const welcome = useBrandingState((s) => s.branding.welcome_line);
  const [query, setQuery] = useState('');

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return notices;
    return notices.filter((n) => n.name.toLowerCase().includes(q) || n.license.toLowerCase().includes(q));
  }, [query]);

  return (
    <PublicPageShell eyebrow="About" title={`About ${productName}`} subtitle={welcome ?? undefined}>
          <Box component="section" aria-labelledby="about-site">
            <Typography id="about-site" component="h2" variant="h5" sx={{ mb: 1 }}>
              About this site
            </Typography>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, mb: 1 }}>
              {logo && (
                <BrandLogoImage src={logo} height={48} maxWidth={160} />
              )}
              <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
                {productName}
              </Typography>
            </Box>
            <Typography sx={{ mb: 1 }}>
              {productName} connects people who need legal help with verified lawyers, from finding
              the right one to meeting them online.
            </Typography>
            <Typography color="text.secondary">This site runs {SOFTWARE} software.</Typography>
          </Box>

          <Box
            component="ul"
            aria-label="What you can do here"
            sx={{ listStyle: 'none', m: 0, mt: 3, p: 0, display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, minmax(0, 1fr))' } }}
          >
            {FEATURES.map((f) => (
              <Box
                component="li"
                key={f.title}
                sx={{ display: 'flex', gap: 1.5, p: 2, borderRadius: 2, border: '1px solid', borderColor: 'divider', bgcolor: 'brand.desk' }}
              >
                <Box aria-hidden sx={{ color: 'primary.main', display: 'flex', pt: 0.25 }}>{f.icon}</Box>
                <Box>
                  <Typography sx={{ fontWeight: 600 }}>{f.title}</Typography>
                  <Typography variant="body2" color="text.secondary">{f.text}</Typography>
                </Box>
              </Box>
            ))}
          </Box>

          <Divider sx={{ my: 3 }} />

          <Box component="section" aria-labelledby="about-licence">
            <Typography id="about-licence" component="h2" variant="h5" sx={{ mb: 1 }}>
              Software licence
            </Typography>
            {projectLicense ? (
              <>
                <Typography sx={{ mb: 1 }}>
                  {SOFTWARE}&apos;s own code is released under the {projectLicense.title}.
                </Typography>
                <Disclosure label="full licence text" text={projectLicense.text} id="project-licence-text" />
              </>
            ) : (
              <Typography>
                {SOFTWARE}&apos;s own code: all rights reserved. A licence has not been granted yet.
              </Typography>
            )}
          </Box>

          <Divider sx={{ my: 3 }} />

          <Box component="section" aria-labelledby="about-oss">
            <Typography id="about-oss" component="h2" variant="h5" sx={{ mb: 1 }}>
              Open-source notices
            </Typography>
            <Typography sx={{ mb: 2 }}>
              {SOFTWARE} is built with these third-party packages, each under its own licence.
            </Typography>
            <TextField
              size="small"
              fullWidth
              label="Filter by package or licence"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              sx={{ mb: 1 }}
            />
            <Typography variant="body2" color="text.secondary" role="status" sx={{ mb: 1 }}>
              {query.trim() ? `${shown.length} of ${notices.length} packages` : `${notices.length} packages`}
            </Typography>
            <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0 }}>
              {shown.map((n) => {
                const key = `${n.name}@${n.version}`;
                return (
                  <Box
                    component="li"
                    key={key}
                    sx={{ py: 1, borderTop: '1px solid', borderColor: 'divider' }}
                  >
                    <Box sx={{ display: 'flex', flexWrap: 'wrap', columnGap: 1.5, alignItems: 'baseline' }}>
                      <Typography sx={{ fontWeight: 600, wordBreak: 'break-word' }}>{n.name}</Typography>
                      <Typography variant="body2" color="text.secondary">
                        {n.version}
                      </Typography>
                      <Typography variant="body2">{n.license}</Typography>
                    </Box>
                    {n.text !== null ? (
                      <Disclosure label="licence text" text={texts[n.text]} id={`lic-${key}`} />
                    ) : (
                      <Typography variant="caption" color="text.secondary">
                        No licence file shipped with this package.
                      </Typography>
                    )}
                  </Box>
                );
              })}
            </Box>
          </Box>

          <Divider sx={{ my: 3 }} />

          <Box component="section" aria-labelledby="about-trademarks">
            <Typography id="about-trademarks" component="h2" variant="h5" sx={{ mb: 1 }}>
              Trademarks
            </Typography>
            <Typography sx={{ mb: 1 }}>{ANDROID_TRADEMARK_NOTICE}</Typography>
            <Typography>
              {ANDROID_ROBOT_CC_NOTICE.replace('Creative Commons 3.0 Attribution License.', '')}
              <Link href="https://creativecommons.org/licenses/by/3.0/" target="_blank" rel="noopener noreferrer">
                Creative Commons 3.0 Attribution License
              </Link>
              .
            </Typography>
          </Box>
    </PublicPageShell>
  );
}
