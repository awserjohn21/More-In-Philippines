import { Button } from '@mui/material';
import { useNavigate } from 'react-router-dom';
import StatusPage from './StatusPage';

/** Shown to a signed-in user whose role cannot open the page. `signInPath` is where the route
 *  guard used to send them, so someone with a second account still has a way in. */
export default function ForbiddenPage({ signInPath }: { signInPath: string }) {
  const navigate = useNavigate();
  return (
    <StatusPage
      fill
      code={403}
      face="forbidden"
      title="You don't have access"
      body="Your account can't open this page. If you think it should, ask your Host to check your permissions."
      actions={
        <>
          <Button variant="contained" onClick={() => navigate('/')}>Go to home</Button>
          <Button variant="outlined" color="inherit" onClick={() => navigate(signInPath)}>
            Sign in with another account
          </Button>
        </>
      }
    />
  );
}
