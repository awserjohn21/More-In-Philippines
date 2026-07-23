/** Module-level ring buffer of the last ~10 console errors/exceptions, buffered in-memory
 * (not persisted). Installed once at app root via `installGlobalErrorListeners()`. Consumed
 * by EscalationWidget when auto-attaching diagnostic context to an escalation. */

const MAX_ENTRIES = 10;
const buffer: string[] = [];

function push(entry: string) {
  buffer.push(entry);
  if (buffer.length > MAX_ENTRIES) buffer.shift();
}

export function getRecentErrors(): string[] {
  return [...buffer];
}

let installed = false;

export function installGlobalErrorListeners() {
  if (installed) return;
  installed = true;

  window.addEventListener("error", (event) => {
    push(`${event.message} (${event.filename}:${event.lineno})`);
  });

  window.addEventListener("unhandledrejection", (event) => {
    const reason = event.reason;
    const message =
      reason instanceof Error ? `${reason.name}: ${reason.message}` : String(reason);
    push(`Unhandled rejection: ${message}`);
  });
}

/** Called by ErrorBoundary when it catches a render error, so those are captured too. */
export function recordBoundaryError(error: Error) {
  push(`${error.name}: ${error.message}`);
}
