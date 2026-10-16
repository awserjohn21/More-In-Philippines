// Lets the Host make the app fail on purpose, to check that a crash reaches the error page, the
// bug report and the server log. Reached only by typing its address; nothing links to it.
//
// This runs when the Host opens the bug testing page and presses a button. It goes wrong as: a
// crash button that does nothing (the error was swallowed before the error page could catch it),
// a server-error button that reports "forbidden" (the account is not the Host), or an error that
// shows on screen but never appears in the server log under "[bug]".
import { useState } from "react";
import { Alert, Box, Button, Container, Stack, Typography } from "@mui/material";
import api, { extractApiError, extractApiErrorCode } from "../Utils/apiClient";

function Crash(): never {
  throw new Error("Simulated crash from the bug testing page");
}

// The first button throws in render so the root error boundary handles it like a real crash.
// The second asks the backend to fail, which it logs with the "[bug]" tag.
export default function BugTestingPage() {
  const [crash, setCrash] = useState(false);
  const [serverResult, setServerResult] = useState<string | null>(null);

  if (crash) return <Crash />;

  const triggerServerError = async () => {
    try {
      await api.post("/api/superadmin/bug-testing/server-error");
      setServerResult("The server did not fail, which is not expected.");
    } catch (err) {
      const code = extractApiErrorCode(err) ?? "NO_CODE";
      setServerResult(`${code}: ${extractApiError(err)}`);
    }
  };

  return (
    <Container maxWidth="sm" sx={{ py: 6 }}>
      <Typography variant="h4" gutterBottom>Bug testing</Typography>
      <Typography color="text.secondary" sx={{ mb: 3 }}>
        Each button simulates a real bug so you can see where it ends up.
      </Typography>
      <Stack spacing={2}>
        <Box>
          <Button variant="contained" color="error" onClick={() => setCrash(true)}>
            Crash this page
          </Button>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
            Shows the error page. Report an Issue afterwards carries this error.
          </Typography>
        </Box>
        <Box>
          <Button variant="outlined" color="error" onClick={triggerServerError}>
            Trigger a server error
          </Button>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
            The server logs it as "[bug]"; search that in Cloud Logging.
          </Typography>
        </Box>
        {serverResult && <Alert severity="error">{serverResult}</Alert>}
      </Stack>
    </Container>
  );
}
