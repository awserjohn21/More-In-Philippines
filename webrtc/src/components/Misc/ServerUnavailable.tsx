import { useState } from 'react';
import { Box, Button } from '@mui/material';
import api from '../Utils/apiClient';
import { useServerStatusState } from '../States/ServerStatusState';
import StatusPage from './StatusPage';

/** Full-screen 503 page, shown over the app while the backend is not answering. Clears itself on
 *  the next successful response, so a recovered server needs no reload. */
export default function ServerUnavailable() {
  const unavailable = useServerStatusState((s) => s.unavailable);
  const [checking, setChecking] = useState(false);
  if (!unavailable) return null;

  const retry = async () => {
    setChecking(true);
    try {
      // The success interceptor clears the flag; a failure leaves this page up.
      await api.get('/api/version');
    } catch {
      /* still down */
    } finally {
      setChecking(false);
    }
  };

  return (
    <Box
      role="alert"
      sx={{ position: 'fixed', inset: 0, zIndex: (t) => t.zIndex.modal + 100, bgcolor: 'background.default', color: 'text.primary', overflowY: 'auto' }}
    >
      <StatusPage
        fill
        code={503}
        face="offline"
        title="Can't reach the server"
        body="MoreInLaw isn't responding right now. Check your connection, then try again in a minute."
        actions={<Button variant="contained" disabled={checking} onClick={retry}>Try again</Button>}
      />
    </Box>
  );
}
