import { useCallback, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { Alert, Button, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle, Snackbar } from '@mui/material';
import { ANDROID_APP_FILE_IDS, ANDROID_DRIVE_API_KEY, androidAppUrl } from '../../config/androidApp';
import { findWorkingCopy, probeCopy, shuffled, startDownload } from './androidDownload';

type Notice = { severity: 'success' | 'info' | 'error'; text: string; retry?: boolean } | null;

// A second tap within this time is almost always "did it start?"; another 2.7 GB download would
// only waste the visitor's data and Google's daily allowance for the copy.
const ALREADY_STARTED_MS = 60_000;

/**
 * The Android download for the landing page's links. A tap checks the copies in random order and
 * downloads the first one Google serves; when every copy is paused, or Google cannot be reached,
 * the visitor reads why instead of landing on Google's error page.
 */
export function useAndroidDownload(onUseWeb: () => void): {
  onClick: (event: MouseEvent<HTMLElement>) => void;
  checking: boolean;
  feedback: ReactNode;
} {
  const [checking, setChecking] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const [allPaused, setAllPaused] = useState(false);
  const startedAt = useRef(0);
  const busy = useRef(false);

  const run = useCallback(async () => {
    if (busy.current) return;
    if (Date.now() - startedAt.current < ALREADY_STARTED_MS) {
      setNotice({ severity: 'info', text: "Your download is already on its way. Check your browser's downloads." });
      return;
    }
    busy.current = true;
    setChecking(true);
    setAllPaused(false);
    const urls = shuffled(ANDROID_APP_FILE_IDS.map((id) => androidAppUrl(id, ANDROID_DRIVE_API_KEY)));
    const choice = await findWorkingCopy(urls, (url) => probeCopy(url));
    busy.current = false;
    setChecking(false);
    if ('url' in choice) {
      startedAt.current = Date.now();
      startDownload(choice.url);
      setNotice({ severity: 'success', text: 'Your download has started (2.7 GB). Your browser may ask you to confirm: tap "Download anyway".' });
    } else if (choice.reason === 'blocked') {
      setAllPaused(true);
    } else {
      setNotice({ severity: 'error', text: "We couldn't reach the download. Check your internet connection and try again.", retry: true });
    }
  }, []);

  const onClick = useCallback((event: MouseEvent<HTMLElement>) => {
    // Middle-click and Ctrl/Cmd-click keep the plain link, so a visitor can still copy or open it.
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    void run();
  }, [run]);

  const feedback = (
    <>
      <Snackbar open={notice !== null} autoHideDuration={notice?.retry ? null : 8000} onClose={(_, reason) => { if (reason !== 'clickaway') setNotice(null); }} anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}>
        {notice ? (
          <Alert
            severity={notice.severity}
            variant="filled"
            onClose={() => setNotice(null)}
            action={notice.retry ? <Button color="inherit" size="small" onClick={() => { setNotice(null); void run(); }}>Try again</Button> : undefined}
          >
            {notice.text}
          </Alert>
        ) : undefined}
      </Snackbar>
      <Dialog open={allPaused} onClose={() => setAllPaused(false)} aria-labelledby="android-paused-title">
        <DialogTitle id="android-paused-title">The Android app is very popular today</DialogTitle>
        <DialogContent>
          <DialogContentText>
            So many people are downloading MoreInLaw that Google has paused the download for a few hours.
            Please try again later today. You can use MoreInLaw on the web right now.
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setAllPaused(false)}>Close</Button>
          <Button onClick={() => { setAllPaused(false); onUseWeb(); }}>Use MoreInLaw on the web</Button>
          <Button variant="contained" onClick={() => { setAllPaused(false); void run(); }}>Try again</Button>
        </DialogActions>
      </Dialog>
    </>
  );

  return { onClick, checking, feedback };
}
