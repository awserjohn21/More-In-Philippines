import { useEffect, useState } from 'react';
import './App.css'
import { Navbar, Nav } from 'react-bootstrap';
import { useNavigate, Link } from 'react-router-dom';
import api from './components/Utils/apiClient';
import { Box, Container, Typography, Button, Stack, Card, CardContent } from '@mui/material';
import DescriptionOutlinedIcon from '@mui/icons-material/DescriptionOutlined';
import GroupsOutlinedIcon from '@mui/icons-material/GroupsOutlined';
import VerifiedUserOutlinedIcon from '@mui/icons-material/VerifiedUserOutlined';
import LawyersPreview from './components/Client/Lawyers/LawyersPreview';

const FEATURES = [
  {
    icon: <DescriptionOutlinedIcon sx={{ fontSize: 36, color: '#2563eb' }} />,
    title: 'Document Automation',
    description: 'Generate affidavits, pleadings, letters, and filings using templates and customizable fields — with far fewer errors and in a fraction of the time.',
  },
  {
    icon: <GroupsOutlinedIcon sx={{ fontSize: 36, color: '#2563eb' }} />,
    title: 'Live Collaboration',
    description: 'Co-edit documents and join video sessions with clients in real time, all within a single integrated workspace.',
  },
  {
    icon: <VerifiedUserOutlinedIcon sx={{ fontSize: 36, color: '#2563eb' }} />,
    title: 'AI-Assisted Compliance',
    description: 'Automated screening checks affidavits and certificates against formal legal requirements before they reach a reviewer.',
  },
];

/** Landing page: auto-redirects based on active tab context. Lawyer → /admin/dashboard, client → /home. Shows landing with Login only when no valid session exists. */
function App() {
  const navigate = useNavigate();
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    const checkSession = async () => {
      try {
        const resp = await api.get('/api/verify_bearer');
        const role = resp?.data?.role;
        if (role === 'lawyer') {
          navigate('/admin/dashboard');
        } else {
          navigate('/home');
        }
      } catch {
        // no valid session — stay on landing page
      } finally {
        setChecking(false);
      }
    };
    checkSession();
  }, []);

  if (checking) return null;

  return (
    <>
      <Navbar bg="white" expand="lg" className="px-4 px-md-5" fixed="top" style={{ borderBottom: '1px solid #e5e7eb' }}>
        <Navbar.Brand as={Link} to="/" style={{ fontWeight: 700, color: '#0f172a', fontSize: '1.05rem' }}>
          Auto Drafter
        </Navbar.Brand>
        <Navbar.Toggle aria-controls="landing-nav" />
        <Navbar.Collapse id="landing-nav">
          <Nav className="ms-auto gap-1 align-items-center">
            <Nav.Link onClick={() => navigate('/admin')} style={{ color: '#374151', fontSize: '0.95rem' }}>
              Lawyer Login
            </Nav.Link>
            <Nav.Link onClick={() => navigate('/login')} style={{ color: '#374151', fontSize: '0.95rem' }}>
              Client Portal
            </Nav.Link>
          </Nav>
        </Navbar.Collapse>
      </Navbar>

      {/* Hero */}
      <Box
        sx={{
          minHeight: '100vh',
          display: 'flex',
          alignItems: 'center',
          background:
            'radial-gradient(ellipse 900px 500px at 10% 0%, rgba(219,234,254,0.6) 0%, transparent 65%),' +
            'radial-gradient(ellipse 700px 500px at 90% 100%, rgba(254,243,199,0.45) 0%, transparent 65%),' +
            '#fafbfc',
        }}
      >
        <Container maxWidth="md">
          <Box sx={{ textAlign: 'center', pt: { xs: 12, md: 14 }, pb: { xs: 8, md: 10 } }}>
            <Typography
              component="h1"
              sx={{
                fontWeight: 700,
                color: '#0f172a',
                letterSpacing: '-0.025em',
                fontSize: { xs: '2.4rem', md: '3.2rem' },
                lineHeight: 1.1,
                mb: 2.5,
              }}
            >
              Auto Drafter
            </Typography>
            <Typography
              variant="h6"
              sx={{ fontWeight: 400, color: '#475569', lineHeight: 1.75, mb: 5, maxWidth: 580, mx: 'auto' }}
            >
              Document automation built for law firms — streamlining affidavits,
              pleadings, filings, and client collaboration in one place.
            </Typography>
            <Box
              sx={{
                display: 'flex',
                flexDirection: { xs: 'column', sm: 'row' },
                justifyContent: 'center',
                alignItems: 'center',
                gap: 2,
                width: '100%',
              }}
            >
              <Button
                variant="contained"
                size="large"
                onClick={() => navigate('/admin')}
                disableElevation
                sx={{
                  m: 0,
                  bgcolor: '#1e3a5f',
                  px: 4,
                  py: 1.5,
                  textTransform: 'none',
                  fontWeight: 600,
                  fontSize: '0.97rem',
                  borderRadius: 2,
                  '&:hover': { bgcolor: '#162c48' },
                }}
              >
                Lawyer Login
              </Button>
              <Button
                variant="outlined"
                size="large"
                onClick={() => navigate('/login')}
                sx={{
                  m: 0,
                  borderColor: '#1e3a5f',
                  color: '#1e3a5f',
                  px: 4,
                  py: 1.5,
                  textTransform: 'none',
                  fontWeight: 600,
                  fontSize: '0.97rem',
                  borderRadius: 2,
                  '&:hover': { bgcolor: 'rgba(30,58,95,0.04)', borderColor: '#1e3a5f' },
                }}
              >
                Client Portal
              </Button>
            </Box>
          </Box>
        </Container>
      </Box>

      {/* Feature cards */}
      <Box sx={{ bgcolor: '#ffffff', borderTop: '1px solid #e5e7eb', py: { xs: 7, md: 10 } }}>
        <Container maxWidth="lg">
          <Stack direction={{ xs: 'column', md: 'row' }} spacing={3}>
            {FEATURES.map((f) => (
              <Card
                key={f.title}
                elevation={0}
                sx={{
                  flex: 1,
                  border: '1px solid #e5e7eb',
                  borderRadius: 3,
                  transition: 'box-shadow 200ms ease',
                  '&:hover': { boxShadow: '0 8px 24px rgba(15,23,42,0.08)' },
                }}
              >
                <CardContent sx={{ p: 4 }}>
                  <Box sx={{ mb: 2 }}>{f.icon}</Box>
                  <Typography variant="h6" sx={{ fontWeight: 700, color: '#0f172a', mb: 1 }}>
                    {f.title}
                  </Typography>
                  <Typography variant="body2" sx={{ color: '#64748b', lineHeight: 1.75 }}>
                    {f.description}
                  </Typography>
                </CardContent>
              </Card>
            ))}
          </Stack>
        </Container>
      </Box>

      {/* Lawyers showcase */}
      <Box
        sx={{
          bgcolor: 'grey.50',
          borderTop: '1px solid',
          borderColor: 'divider',
          py: { xs: 8, md: 11 },
        }}
      >
        <Container maxWidth="lg">
          <Typography
            variant="caption"
            sx={{
              fontWeight: 600,
              textTransform: 'uppercase',
              letterSpacing: 0.8,
              color: 'text.secondary',
              display: 'block',
              mb: 0.75,
            }}
          >
            Verified Professionals
          </Typography>
          <Typography variant="h5" sx={{ fontWeight: 700, mb: 1 }}>
            Find a Lawyer
          </Typography>
          <Typography
            variant="body2"
            color="text.secondary"
            sx={{ mb: 5, maxWidth: 520 }}
          >
            Certified legal professionals available through Auto Drafter — ready
            to assist with your affidavits, filings, and legal consultations.
          </Typography>

          <LawyersPreview />

          <Box sx={{ textAlign: 'center', mt: 5 }}>
            <Button
              variant="outlined"
              size="large"
              onClick={() => navigate('/lawyers')}
              sx={{ px: 5 }}
            >
              View All Lawyers
            </Button>
          </Box>
        </Container>
      </Box>
    </>
  );
}

export default App
