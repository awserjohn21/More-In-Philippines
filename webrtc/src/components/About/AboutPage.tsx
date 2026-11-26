// The public About page: what this site is, who it is for, what people can do on it, and how to get
// started or get in touch. It goes wrong as a blank page, missing logo or welcome line, or a button
// that leads nowhere. This runs when someone opens About from the site footer.

import type { ReactNode } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { Box, Button, Divider, Link, Typography } from '@mui/material';
import VerifiedUserOutlinedIcon from '@mui/icons-material/VerifiedUserOutlined';
import VideoCameraFrontOutlinedIcon from '@mui/icons-material/VideoCameraFrontOutlined';
import LockOutlinedIcon from '@mui/icons-material/LockOutlined';
import VolunteerActivismOutlinedIcon from '@mui/icons-material/VolunteerActivismOutlined';
import PersonOutlineIcon from '@mui/icons-material/PersonOutlineOutlined';
import WorkOutlineIcon from '@mui/icons-material/WorkOutlineOutlined';
import { ANDROID_ROBOT_CC_NOTICE, ANDROID_TRADEMARK_NOTICE } from '../../config/androidApp';
import PublicPageShell from '../Landing/PublicPageShell';
import { useBrandingState, useProductName } from '../States/BrandingState';
import BrandGlyph from '../Misc/BrandGlyph';

const SOFTWARE = 'MoreInLaw';

interface Card {
  icon: ReactNode;
  title: string;
  text: string;
}

// Keep each line true of what the app does; the privacy notice holds the precise wording.
const AUDIENCES: Card[] = [
  {
    icon: <PersonOutlineIcon />,
    title: 'People who need legal help',
    text: 'Find a verified lawyer by practice area, book a time that suits you, and meet online. If you cannot afford a lawyer, apply for Pro Bono help.',
  },
  {
    icon: <WorkOutlineIcon />,
    title: 'Lawyers',
    text: 'A verified profile clients can find, bookings in one place, and a private video room with shared documents. Guest links bring in people without an account.',
  },
];

const FEATURES: Card[] = [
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

function CardGrid({ label, cards }: { label: string; cards: Card[] }) {
  return (
    <Box
      component="ul"
      aria-label={label}
      sx={{ listStyle: 'none', m: 0, p: 0, display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, minmax(0, 1fr))' } }}
    >
      {cards.map((c) => (
        <Box
          component="li"
          key={c.title}
          sx={{ display: 'flex', gap: 1.5, p: 2, borderRadius: 2, border: '1px solid', borderColor: 'divider', bgcolor: 'brand.desk' }}
        >
          <Box aria-hidden sx={{ color: 'primary.main', display: 'flex', pt: 0.25 }}>{c.icon}</Box>
          <Box>
            <Typography sx={{ fontWeight: 600 }}>{c.title}</Typography>
            <Typography variant="body2" color="text.secondary">{c.text}</Typography>
          </Box>
        </Box>
      ))}
    </Box>
  );
}

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <Box component="section" aria-labelledby={id} sx={{ mt: 4 }}>
      <Typography id={id} component="h2" variant="h5" sx={{ mb: 1.5 }}>
        {title}
      </Typography>
      {children}
    </Box>
  );
}

/** Public `/about`: what the site is and who it is for, a way in, and the Host's contact. */
export default function AboutPage() {
  const productName = useProductName();
  const hasLogo = useBrandingState((s) => !!s.branding.logo_data_url || (s.branding.org_icon_everywhere && !!s.branding.org_icon_data_url));
  const welcome = useBrandingState((s) => s.branding.welcome_line);
  // The only contact a Host sets (Host Dashboard → Branding); no section rather than an invented address.
  const contactEmail = useBrandingState((s) => s.branding.privacy_contact_email);

  return (
    <PublicPageShell eyebrow="About" title={`About ${productName}`} subtitle={welcome ?? undefined}>
      <Box component="section" aria-labelledby="about-site">
        <Typography id="about-site" component="h2" variant="h5" sx={{ mb: 1 }}>
          About this site
        </Typography>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, mb: 1 }}>
          {hasLogo && <BrandGlyph size={48} maxWidth={160} />}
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

      <Section id="about-audience" title="Who it's for">
        <CardGrid label="Who it's for" cards={AUDIENCES} />
      </Section>

      <Section id="about-features" title="What you can do here">
        <CardGrid label="What you can do here" cards={FEATURES} />
      </Section>

      <Section id="about-start" title="Get started">
        <Typography sx={{ mb: 2 }}>
          Getting legal help should be simple, private and close to home.
        </Typography>
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1.5, mb: 1.5 }}>
          <Button component={RouterLink} to="/" variant="contained" sx={{ textTransform: 'none', fontWeight: 600 }}>
            Find a lawyer
          </Button>
          <Button component={RouterLink} to="/admin/signup" variant="outlined" sx={{ textTransform: 'none', fontWeight: 600 }}>
            Join as a lawyer
          </Button>
        </Box>
        <Typography variant="body2">
          Need free legal help?{' '}
          <Link component={RouterLink} to="/signup">Request Pro Bono</Link>
        </Typography>
      </Section>

      {contactEmail && (
        <Section id="about-contact" title="Get in touch">
          <Typography>
            Questions about {productName}? Email{' '}
            <Link href={`mailto:${contactEmail}`}>{contactEmail}</Link>.
          </Typography>
        </Section>
      )}

      <Divider sx={{ my: 4 }} />

      <Box component="section" aria-labelledby="about-trademarks">
        <Typography id="about-trademarks" component="h2" variant="h6" sx={{ mb: 1 }}>
          Trademarks
        </Typography>
        <Typography variant="body2" sx={{ mb: 1 }}>{ANDROID_TRADEMARK_NOTICE}</Typography>
        <Typography variant="body2">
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
