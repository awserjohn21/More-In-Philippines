import { Box, Button } from '@mui/material';
import { useNavigate } from 'react-router-dom';
import PublicNav from './PublicNav';
import StatusPage from './StatusPage';

/** Public catch-all for unknown URLs; mounted as the last route so it never shadows a real one. */
export default function NotFoundPage() {
  const navigate = useNavigate();
  return (
    <Box sx={{ minHeight: '100vh', display: 'flex', flexDirection: 'column' }}>
      <PublicNav />
      <StatusPage
        code={404}
        face="notFound"
        title="Page not found"
        body="The page you are looking for does not exist or has moved. Check the address, or start again from the home page."
        actions={<Button variant="contained" onClick={() => navigate('/')}>Go to home</Button>}
      />
    </Box>
  );
}
