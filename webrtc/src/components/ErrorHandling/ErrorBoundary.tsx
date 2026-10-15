import { Component, ErrorInfo, ReactNode } from "react";
import { Button } from "@mui/material";
import StatusPage from "../Misc/StatusPage";
import { goHomeHard, reloadPage } from "./pageNavigation";
import { recordBoundaryError } from "./clientLogBuffer";

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
}

/** Lightweight root-level error boundary. Records the error into the shared client log buffer
 * (see clientLogBuffer.ts) so a bug report filed from inside the MoreInLaw app can carry it, and shows a
 * mascot status page instead of a blank white screen. */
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
        <StatusPage
          fill
          code={500}
          face="crashed"
          title="Something went wrong"
          body="This page hit an error and stopped loading. Reload to try again. If it keeps happening, go back to the home page and report the issue."
          actions={
            <>
              <Button variant="contained" onClick={reloadPage}>Reload</Button>
              <Button variant="outlined" color="inherit" onClick={goHomeHard}>Go to home</Button>
            </>
          }
        />
      );
    }
    return this.props.children;
  }
}

export default ErrorBoundary;
