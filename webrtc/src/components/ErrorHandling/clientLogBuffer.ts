/** Module-level ring buffer of recent client-side log lines, buffered in-memory (not
 * persisted). Installed once at app root via `installGlobalErrorListeners()`. Consumed by
 * EscalationWidget when auto-attaching logs to a filed ticket, and mirrors what
 * `services::log_ring_buffer` does on the backend for server logs.
 *
 * Replaces `errorRingBuffer.ts`: entries are now structured (`ClientLogEntry`) instead of bare
 * strings, and the buffer captures `console.error`/`console.warn` in addition to uncaught
 * errors, rejections, and render-boundary catches — the escalation widget's own copy always
 * claimed "recent console errors are attached automatically", which wasn't previously true. */

export type ClientLogLevel = "log" | "info" | "warn" | "error" | "fatal";

/** One buffered client-side log line. This is the wire shape: it goes straight into
 * `CreateTicketRequest.client_logs` and, on the ticket, into `attached_logs.client`. */
export interface ClientLogEntry {
  /** ISO-8601, the browser's own clock — may be skewed from the server's. */
  ts: string;
  level: ClientLogLevel;
  /** Already serialized, redacted, and truncated. Never an object. */
  message: string;
  /** "console" | "window.onerror" | "unhandledrejection" | "boundary" — advisory label only. */
  source?: string;
}

export interface InstallLogCaptureOptions {
  /** console.log/info too. Default false — noisy, and the likeliest carrier of incidental PII. */
  captureConsoleLog?: boolean;
  /** Default true. Set false to leave console untouched (e.g. a test asserting on console calls
   * without caring about capture). */
  patchConsole?: boolean;
}

/** >= 20 with headroom: a single React dev-mode render can emit several console.warns, and a
 * tight buffer would be flushed by that noise before the reporter ever opens the widget. */
export const MAX_CLIENT_LOG_ENTRIES = 50;
export const MAX_LOG_MESSAGE_CHARS = 2_000;
export const DEFAULT_LOG_WINDOW = 20;

const TRUNCATION_SUFFIX = "… (truncated)";
/** Tag on the patched console function so re-install after HMR (which resets module-scope
 * `installed` but not the `console` object itself) can detect an existing patch and bail. */
const PATCH_TAG = "__autodrafterLogCapture";

let buffer: ClientLogEntry[] = [];
let installed = false;

// Listener references kept at module scope so `uninstall` can remove the exact functions
// (and so re-install after uninstall doesn't double-attach).
let errorListener: ((event: ErrorEvent) => void) | null = null;
let rejectionListener: ((event: PromiseRejectionEvent) => void) | null = null;

// Saved originals for console patching. `unpatchConsole` only restores from here if the
// current `console.<fn>` is still our own patch — never clobber a later patcher's work.
let originalConsole: {
  error: typeof console.error;
  warn: typeof console.warn;
  log: typeof console.log;
  info: typeof console.info;
} | null = null;

function nowIso(): string {
  return new Date().toISOString();
}

function push(entry: ClientLogEntry) {
  buffer.push(entry);
  if (buffer.length > MAX_CLIENT_LOG_ENTRIES) buffer.shift();
}

/** Replaces credential-shaped substrings before anything is stored. Escalation ships these
 * lines to a GitHub issue — this is a mitigation, not a guarantee; it catches structured
 * secrets, not arbitrary free-text leakage. Mirrors the backend's redaction posture. */
function redact(message: string): string {
  return message
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]{8,}/g, "Bearer [redacted]")
    .replace(/nsec1[02-9ac-hj-np-z]{20,}/g, "[redacted-nsec]")
    .replace(/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, "[redacted-jwt]")
    .replace(/data:(?:image|application)\/[a-z0-9+.-]+;base64,[A-Za-z0-9+/=]{40,}/gi, "data:[redacted-data-url]")
    .replace(/("(?:password|secret|token|private_key)"\s*:\s*")[^"]*(")/gi, "$1[redacted]$2");
}

function truncate(message: string): string {
  if (message.length <= MAX_LOG_MESSAGE_CHARS) return message;
  return message.slice(0, MAX_LOG_MESSAGE_CHARS) + TRUNCATION_SUFFIX;
}

function circularSafeReplacer() {
  const seen = new WeakSet<object>();
  return (_key: string, value: unknown) => {
    if (typeof value === "object" && value !== null) {
      if (seen.has(value)) return "[circular]";
      seen.add(value);
    }
    return value;
  };
}

function serializeOne(value: unknown): string {
  if (typeof value === "string") return value;
  if (value instanceof Error) {
    const stackLines = (value.stack ?? "").split("\n").slice(0, 3).join("\n");
    return stackLines ? `${value.name}: ${value.message}\n${stackLines}` : `${value.name}: ${value.message}`;
  }
  try {
    return JSON.stringify(value, circularSafeReplacer());
  } catch {
    try {
      return String(value);
    } catch {
      return "[unserializable]";
    }
  }
}

function serializeArgs(args: unknown[]): string {
  return args.map(serializeOne).join(" ");
}

function record(level: ClientLogLevel, rawMessage: string, source?: string) {
  push({
    ts: nowIso(),
    level,
    message: truncate(redact(rawMessage)),
    source,
  });
}

/** Manual entry point for app code that wants a breadcrumb without shouting at the console. */
export function recordLog(level: ClientLogLevel, message: string): void {
  record(level, message, "manual");
}

/** Called by ErrorBoundary when it catches a render error, so those are captured too. */
export function recordBoundaryError(error: Error, info?: { componentStack?: string }): void {
  const stack = info?.componentStack
    ? info.componentStack.split("\n").slice(0, 5).join("\n")
    : undefined;
  const message = stack ? `${error.name}: ${error.message}\n${stack}` : `${error.name}: ${error.message}`;
  record("fatal", message, "boundary");
}

// Re-entrancy latch: guards against a *third-party* patcher (a monitoring SDK, a logging
// proxy) that calls back into console while our capture code is running. The module itself
// makes zero console.* calls, which is what actually prevents a self-induced loop.
let capturing = false;

function patchConsole(captureConsoleLog: boolean) {
  if ((console.error as unknown as Record<string, boolean>)[PATCH_TAG]) return;

  originalConsole = {
    error: console.error,
    warn: console.warn,
    log: console.log,
    info: console.info,
  };

  const wrap = (level: ClientLogLevel, original: (...args: unknown[]) => void) => {
    const patched = (...args: unknown[]) => {
      // Forward first, unconditionally: capture failing must never suppress real console
      // output.
      original(...args);
      if (capturing) return;
      capturing = true;
      try {
        record(level, serializeArgs(args), "console");
      } catch {
        // Deliberately silent — calling console here would re-enter this same wrapper.
      } finally {
        capturing = false;
      }
    };
    (patched as unknown as Record<string, boolean>)[PATCH_TAG] = true;
    return patched;
  };

  console.error = wrap("error", originalConsole.error);
  console.warn = wrap("warn", originalConsole.warn);
  if (captureConsoleLog) {
    console.log = wrap("log", originalConsole.log);
    console.info = wrap("info", originalConsole.info);
  }
}

function unpatchConsole() {
  if (!originalConsole) return;
  if ((console.error as unknown as Record<string, boolean>)[PATCH_TAG]) {
    console.error = originalConsole.error;
  }
  if ((console.warn as unknown as Record<string, boolean>)[PATCH_TAG]) {
    console.warn = originalConsole.warn;
  }
  if ((console.log as unknown as Record<string, boolean>)[PATCH_TAG]) {
    console.log = originalConsole.log;
  }
  if ((console.info as unknown as Record<string, boolean>)[PATCH_TAG]) {
    console.info = originalConsole.info;
  }
  originalConsole = null;
}

/** Installs window error/rejection listeners and (by default) patches console.error/warn.
 * Idempotent: safe under React StrictMode double-invoke and Vite HMR re-evaluation. */
export function installGlobalErrorListeners(options?: InstallLogCaptureOptions): void {
  if (typeof window === "undefined" || typeof console === "undefined") return;
  if (installed) return;
  installed = true;

  errorListener = (event: ErrorEvent) => {
    record("error", `${event.message} (${event.filename}:${event.lineno})`, "window.onerror");
  };
  window.addEventListener("error", errorListener);

  rejectionListener = (event: PromiseRejectionEvent) => {
    const reason = event.reason;
    const message = reason instanceof Error ? `${reason.name}: ${reason.message}` : String(reason);
    record("error", `Unhandled rejection: ${message}`, "unhandledrejection");
  };
  window.addEventListener("unhandledrejection", rejectionListener);

  if (options?.patchConsole !== false) {
    patchConsole(options?.captureConsoleLog ?? false);
  }
}

/** Test-only teardown: removes listeners and restores the original console methods. */
export function uninstallGlobalErrorListeners(): void {
  if (typeof window !== "undefined") {
    if (errorListener) window.removeEventListener("error", errorListener);
    if (rejectionListener) window.removeEventListener("unhandledrejection", rejectionListener);
  }
  errorListener = null;
  rejectionListener = null;
  unpatchConsole();
  installed = false;
}

/** The last `n` entries, oldest-first. `n` clamped to [0, MAX_CLIENT_LOG_ENTRIES]. Returns
 * copies — callers can't mutate the live buffer. */
export function getRecentLogs(n: number = DEFAULT_LOG_WINDOW): ClientLogEntry[] {
  const clamped = Math.max(0, Math.min(n, MAX_CLIENT_LOG_ENTRIES));
  return buffer.slice(Math.max(0, buffer.length - clamped)).map((e) => ({ ...e }));
}

/** Most recent entry whose level is "error" or "fatal", else null. */
export function getLatestError(): ClientLogEntry | null {
  for (let i = buffer.length - 1; i >= 0; i--) {
    if (buffer[i].level === "error" || buffer[i].level === "fatal") return { ...buffer[i] };
  }
  return null;
}

/** Legacy adapter for any pre-revamp caller expecting `errorRingBuffer`'s `string[]` shape. */
export function getRecentErrors(): string[] {
  return getRecentLogs(MAX_CLIENT_LOG_ENTRIES).map((e) => `[${e.level.toUpperCase()}] ${e.message}`);
}

/** Test helper — empties the buffer. */
export function clearClientLogs(): void {
  buffer = [];
}

/** One line per entry: "<ts>  LEVEL  message". Used by the EscalationWidget preview and the
 * ticket detail modal so both render identically. */
export function formatLogEntries(entries: ClientLogEntry[]): string {
  return entries.map((e) => `${e.ts}  ${e.level.toUpperCase()}  ${e.message}`).join("\n");
}

/** Drops oldest entries until `JSON.stringify(entries).length <= budget`. Pure — used by the
 * escalation widget to keep the payload under the server's size cap. */
export function trimLogsToByteBudget(entries: ClientLogEntry[], budget: number): ClientLogEntry[] {
  let trimmed = entries;
  while (trimmed.length > 1 && JSON.stringify(trimmed).length > budget) {
    trimmed = trimmed.slice(1);
  }
  return trimmed;
}
