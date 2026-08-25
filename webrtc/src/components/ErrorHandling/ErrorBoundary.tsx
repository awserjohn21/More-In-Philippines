import { Component, ErrorInfo, ReactNode } from "react";
import { Alert, Box, Button, Typography } from "@mui/material";
import { recordBoundaryError } from "./clientLogBuffer";

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
}

/** Lightweight root-level error boundary. Records the error into the shared client log buffer
 * (see clientLogBuffer.ts) so the universal EscalationWidget can auto-attach it, and shows a
 * minimal fallback instead of a blank white screen. */
class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false };

  static getDerivedStateFromError(): State {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    // React types componentStack as `string | null`; recordBoundaryError takes
    // `string | undefined`. Both mean "no stack available", so coalesce rather
    // than loosening the helper's signature.
    recordBoundaryError(error, { componentStack: info.componentStack ?? undefined });
    console.error("[ErrorBoundary] caught render error:", error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <Box sx={{ p: 4, maxWidth: 480, mx: "auto", mt: 8 }}>
          <Alert severity="error" sx={{ mb: 2 }}>
            Something went wrong loading this page.
          </Alert>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            Use the "Report an Issue" button to let us know what happened, or reload the page.
          </Typography>
          <Button variant="contained" onClick={() => window.location.reload()}>
            Reload
          </Button>
        </Box>
      );
    }
    return this.props.children;
  }
}

export default ErrorBoundary;
