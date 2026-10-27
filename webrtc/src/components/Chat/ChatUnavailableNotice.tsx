// "Encrypted chat isn't available with this sign-in", shown on both Messages pages when chat
// can't start: the person signed in with a browser extension instead of their private key, or
// the browser can't run WebAssembly. Without it a client saw a reply box that never sends.
import { Alert, type SxProps, type Theme } from "@mui/material";

export function ChatUnavailableNotice({ sx }: { sx?: SxProps<Theme> }) {
  return (
    <Alert severity="info" sx={sx}>
      Encrypted chat isn't available with this sign-in. Chat needs you to sign in with your private
      key; signing in with a browser extension isn't supported yet. It also needs a browser that
      supports WebAssembly.
    </Alert>
  );
}
