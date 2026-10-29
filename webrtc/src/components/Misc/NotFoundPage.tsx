import { useState } from 'react';
import { Box, Button, Typography } from '@mui/material';
import { useNavigate } from 'react-router-dom';
import PublicNav from './PublicNav';
import StatusPage from './StatusPage';
import { DISMISSED_CAPTION, DISMISSED_LINES } from './notFoundLines';

/** Public catch-all for unknown URLs; mounted as the last route so it never shadows a real one. */
export default function NotFoundPage() {
  const navigate = useNavigate();
  const [line] = useState(() => DISMISSED_LINES[Math.floor(Math.random() * DISMISSED_LINES.length)]);
  return (
    <Box sx={{ minHeight: '100vh', display: 'flex', flexDirection: 'column' }}>
      <PublicNav />
      <StatusPage
        code={404}
        face="notFound"
        title="Page not found"
        body="The page you are looking for does not exist or has moved. Check the address, or start again from the home page."
        note={
          <Box sx={{ mt: 0.5 }}>
            <Typography variant="overline" sx={{ display: 'block', lineHeight: 1.6, color: 'text.secondary', letterSpacing: '0.12em' }}>{DISMISSED_CAPTION}</Typography>
            <Typography variant="body2" color="text.secondary" sx={{ fontStyle: 'italic' }}>{line}</Typography>
          </Box>
        }
        actions={<Button variant="contained" onClick={() => navigate('/')}>Go to home</Button>}
      />
    </Box>
  );
}
