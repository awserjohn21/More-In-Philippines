import { Box, Button, Container, Typography } from '@mui/material';
import { useNavigate } from 'react-router-dom';
import PublicNav from './PublicNav';

/** Public catch-all for unknown URLs; mounted as the last route so it never shadows a real one. */
export default function NotFoundPage() {
  const navigate = useNavigate();
  return (
    <>
      <PublicNav />
      <Container maxWidth="sm" sx={{ py: { xs: 8, md: 12 }, textAlign: 'center' }}>
        <Typography variant="overline" color="text.secondary">404</Typography>
        <Typography variant="h4" component="h1" sx={{ fontWeight: 700, mb: 1 }}>
          Page not found
        </Typography>
        <Typography variant="body1" color="text.secondary" sx={{ mb: 4 }}>
          The page you are looking for does not exist or has moved.
        </Typography>
        <Box>
          <Button variant="contained" onClick={() => navigate('/')}>
            Go to home
          </Button>
        </Box>
      </Container>
    </>
  );
}
