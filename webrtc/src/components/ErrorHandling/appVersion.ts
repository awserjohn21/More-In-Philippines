/** Isolates the one `import.meta.env` read the escalation widget needs into its own module.
 * `import.meta` is a syntax error under ts-jest's CJS transform, so any file that touches it
 * directly can't be imported from a test — `jest.mock` this module instead, and the real file
 * (and its `import.meta`) is never loaded. */
export function getAppVersion(): string {
  return (import.meta as { env?: { VITE_APP_VERSION?: string } }).env?.VITE_APP_VERSION ?? "unknown";
}
