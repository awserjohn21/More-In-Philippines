// Holds the live change feed open for the whole app, so booking screens and bells update without a
// reload. Without it, those screens show changes only after the user reloads. This runs when the app
// loads, and connects once the user signs in.

import { useRealtimeConnection } from './useRealtimeConnection';

export default function RealtimeConnection() {
  useRealtimeConnection();
  return null;
}
