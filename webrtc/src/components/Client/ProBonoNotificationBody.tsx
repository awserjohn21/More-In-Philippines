import { useEffect, useMemo, useState } from 'react';
import { Box, Typography } from '@mui/material';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import CheckIcon from '@mui/icons-material/Check';
import { convertToHex, fetchMetadata } from '../Utils/NostrUtilsGlobal';

interface ProBonoNotificationBody {
  code: string;
  lawyer_npub?: string;
}

/**
 * Renders a `probono_approved` notification's body: the approving lawyer's name (resolved
 * live from their npub via Nostr metadata, same fetch used by AppTopBar/LawyerTopBar's own
 * display-name lookups — not a name snapshot, so it can't go stale) plus the pro bono code.
 * Purely presentational — copying happens on tap/click of the whole notification row (see
 * `AppTopBar.tsx`'s `handleNotificationClick`), not a nested button, so it works the same way
 * on mobile as on desktop instead of requiring a precise tap on a small icon. Falls back to
 * showing the raw body string for any pre-existing notification rows that predate the
 * structured JSON body format.
 */
export default function ProBonoNotificationBody({ body, copied }: { body: string; copied: boolean }) {
  const [lawyerName, setLawyerName] = useState<string | null>(null);

  const parsed = useMemo<ProBonoNotificationBody | null>(() => {
    try {
      const value = JSON.parse(body);
      return typeof value?.code === 'string' ? value : null;
    } catch {
      return null;
    }
  }, [body]);

  useEffect(() => {
    if (!parsed?.lawyer_npub) return;
    const hex = convertToHex(parsed.lawyer_npub);
    if (!hex) return;
    let mounted = true;
    fetchMetadata(hex)
      .then((meta) => {
        if (!mounted) return;
        const name = meta?.display_name || meta?.name;
        if (name) setLawyerName(name);
      })
      .catch(() => {});
    return () => { mounted = false; };
  }, [parsed?.lawyer_npub]);

  if (!parsed) {
    return <Typography variant="caption" color="text.secondary">{body}</Typography>;
  }

  return (
    <Box>
      <Typography variant="caption" color="text.secondary">
        {lawyerName ? `From Atty. ${lawyerName}` : 'Your pro bono code:'}
      </Typography>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, mt: 0.5 }}>
        <Box
          component="span"
          sx={{
            fontFamily: 'monospace',
            fontSize: '0.8rem',
            wordBreak: 'break-all',
            bgcolor: 'action.hover',
            px: 1,
            py: 0.25,
            borderRadius: 1,
          }}
        >
          {parsed.code}
        </Box>
        {copied ? (
          <CheckIcon fontSize="inherit" color="success" />
        ) : (
          <ContentCopyIcon fontSize="inherit" color="disabled" />
        )}
      </Box>
      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.25, opacity: 0.6}}>
        {copied ? 'Copied!' : 'Tap to copy'}
      </Typography>
    </Box>
  );
}
