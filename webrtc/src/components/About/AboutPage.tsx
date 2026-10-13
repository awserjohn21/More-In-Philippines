import { useMemo, useState } from 'react';
import { Box, Button, Collapse, Container, Divider, Paper, TextField, Typography } from '@mui/material';
import { notices, texts, projectLicense } from 'virtual:oss-notices';
import PublicNav from '../Misc/PublicNav';
import { useBrandingState, useProductName } from '../States/BrandingState';

const SOFTWARE = 'MoreInLaw';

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
    <>
      <PublicNav />
      <Container maxWidth="md" sx={{ py: { xs: 4, md: 6 } }}>
        <Paper variant="outlined" sx={{ p: { xs: 2.5, md: 4 }, borderRadius: 2 }}>
          <Typography component="h1" variant="h4" sx={{ mb: 3 }}>
            About &amp; licences
          </Typography>

          <Box component="section" aria-labelledby="about-site">
            <Typography id="about-site" component="h2" variant="h6" sx={{ mb: 1 }}>
              About this site
            </Typography>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, mb: 1 }}>
              {logo && (
                <Box component="img" src={logo} alt="" sx={{ maxHeight: 48, maxWidth: 160, objectFit: 'contain' }} />
              )}
              <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
                {productName}
              </Typography>
            </Box>
            {welcome && <Typography sx={{ mb: 1 }}>{welcome}</Typography>}
            <Typography>This site runs {SOFTWARE} software.</Typography>
          </Box>

          <Divider sx={{ my: 3 }} />

          <Box component="section" aria-labelledby="about-licence">
            <Typography id="about-licence" component="h2" variant="h6" sx={{ mb: 1 }}>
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
            <Typography id="about-oss" component="h2" variant="h6" sx={{ mb: 1 }}>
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
        </Paper>
      </Container>
    </>
  );
}
