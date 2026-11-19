import axios, { AxiosResponse, InternalAxiosRequestConfig } from 'axios';
import { API_URL } from '../../config/api';
import { useTokenState } from '../States/AuthStates';
import { useServerStatusState } from '../States/ServerStatusState';
import { getActiveAuthContext } from './AuthContext';

export interface ApiError {
  error: string;
  code?: string;
  details?: Record<string, unknown>;
}

/**
 * Safely extracts a user-facing error message from Axios and unknown errors.
 *
 * Only trusts a raw string response body when the request was made against our own
 * API (base URL === API_URL) — that's the one place the string-body fallback is safe,
 * since our backend's JSON error contract can still be preceded by a plain-text response
 * from Actix's own default error pages. Requests to other origins (e.g. direct-to-S3
 * presigned PUT/GET calls) never get their response body surfaced verbatim: a third-party
 * error body (S3's XML error responses, which can include the access key ID) is not
 * something we control the shape or safety of, so it must never be displayed as-is.
 */
export function extractApiError(err: unknown): string {
  if (axios.isAxiosError(err)) {
    const data = err.response?.data;
    const isOwnApi = err.config?.baseURL === API_URL;
    if (isOwnApi && typeof data === 'string' && data.trim().length > 0) {
      return data.trim();
    }
    if (data && typeof data === 'object' && 'error' in data) {
      return (data as ApiError).error ?? err.message ?? 'An unexpected error occurred.';
    }
    if (!isOwnApi && typeof data === 'string' && data.trim().length > 0) {
      // Third-party (e.g. direct-to-S3) error body — log the full detail for debugging,
      // but never display it: we don't control its shape or safety (it can contain
      // request internals like an access key ID). The UI only gets the HTTP status.
      console.error('Non-API request failed:', { url: err.config?.url, status: err.response?.status, body: data });
      return err.response?.status
        ? `Request failed (HTTP ${err.response.status}). Please try again.`
        : (err.message ?? 'An unexpected error occurred.');
    }
    return err.message ?? 'An unexpected error occurred.';
  }
  if (err instanceof Error) {
    return err.message;
  }
  return 'An unexpected error occurred.';
}

/**
 * Extracts the machine-readable `code` slug from an API error, for the cases where the UI has
 * to branch on *why* a request failed rather than just show the message (e.g. distinguishing
 * `ACCOUNT_HAS_HISTORY` from any other 409 so the caller can offer "deactivate instead").
 *
 * Returns `undefined` when the response carried no code — always pair it with
 * `extractApiError` for the human-facing text rather than switching on the code alone.
 */
export function extractApiErrorCode(err: unknown): string | undefined {
  if (axios.isAxiosError(err)) {
    const data = err.response?.data;
    if (data && typeof data === 'object' && 'code' in data) {
      const code = (data as ApiError).code;
      return typeof code === 'string' ? code : undefined;
    }
  }
  return undefined;
}

// Create an axios instance for API calls. We don't set withCredentials here because
// normal API calls should use the in-memory access token. Only the refresh call uses
// the HTTP-only refresh cookie and sets withCredentials: true.
/**
 * Axios instance for API calls.
 * 
 * Configured with a base URL and default `withCredentials: false`.
 * Authentication is handled via a request interceptor that attaches the Bearer token.
 */
const api = axios.create({
  baseURL: API_URL,
  withCredentials: false,
});

/** Request interceptor: attaches Bearer token from Zustand store when present. */
api.interceptors.request.use((config: InternalAxiosRequestConfig) => {
  const headerContext = config.headers['X-Auth-Context'];
  const activeContext = headerContext || useTokenState.getState().authContext || getActiveAuthContext();

  // The `if (!config.headers) config.headers = {}` guard that used to sit here is gone. Axios
  // v1 normalises `headers` into an `AxiosHeaders` instance before request interceptors run, so
  // it was already unreachable — and a bare `{}` is not assignable to `AxiosRequestHeaders`
  // anyway, which is what made the parameter need `any` in the first place.
  if (activeContext) {
    config.headers['X-Auth-Context'] = activeContext;
  }

  const token = useTokenState.getState().accessToken;
  if (token) {
    config.headers['Authorization'] = `Bearer ${token}`;
  }
  return config;
});

// Response interceptor: if we get 401, try to refresh using the refresh cookie.
// The refresh endpoint must be implemented server-side to read the HTTP-only
// refresh cookie and return a new access token in JSON { token: "..." }.
let isRefreshing = false;
let pendingRequests: Array<(token?: string | null) => void> = [];

/**
 * Calls the refresh endpoint with HTTP-only cookie; on success stores new access token in Zustand and returns it.
 * @returns New access token or null if refresh failed
 */
// Same key as Guest/guestSession.ts's GUEST_SESSION_KEY; inlined because that module imports this
// one, and a guest's renew must work before anything else of the guest flow is loaded.
const GUEST_SESSION_KEY = 'moreinlaw.guestSession';

const isGuestTab = (): boolean => {
  try { return sessionStorage.getItem(GUEST_SESSION_KEY) !== null; } catch { return false; }
};

/**
 * A guest has no refresh cookie, so the login refresh always fails for them, and failing clears
 * the token: a guest still knocking (whose room sockets are refused until admitted) then lost
 * their session and could never join after the lawyer let them in. A guest renews through the
 * guest endpoint instead and keeps its token on failure; the renew hook decides when a visit is over.
 */
async function attemptGuestRenew(): Promise<string | null> {
  const current = useTokenState.getState().accessToken;
  if (!current) return null;
  try {
    const resp = await axios.post(`${API_URL}/api/guest/renew`, {}, {
      timeout: 8000,
      headers: { Authorization: `Bearer ${current}` },
    });
    const newToken = resp.data?.token;
    if (newToken) {
      useTokenState.getState().setAccessToken(newToken);
      return newToken;
    }
  } catch {
    // Kept as is: a dropped renew is retried by the next ping, a closed link ends the visit there.
  }
  return current;
}

async function attemptRefresh(context?: string): Promise<string | null> {
  if (isGuestTab()) return attemptGuestRenew();
  if (!context) {
    return null;
  }

  try {
    // Use a plain axios call that does not use this interceptor to avoid loops.
    const resp = await axios.post(
      `${API_URL}/api/login/refresh`,
      {},
      {
        withCredentials: true,
        timeout: 8000,                       // a hung refresh must not wedge the lock
        headers: {
          'X-Auth-Context': context,
        },
      }
    );

    // Expect { token: string }
    const newToken = resp.data?.token;
    if (newToken) {
      useTokenState.getState().setAccessToken(newToken);
      return newToken;
    }
  } catch {
    // refresh failed (refresh cookie expired or invalid)
    useTokenState.getState().clearAccessToken();
    return null;
  }
  return null;
}

/**
 * Proactively refresh the access token, for callers that are not axios requests.
 *
 * The interceptor below only refreshes *reactively*, off a 401. That is fine for REST, but
 * a WebSocket carries its token in the connect URL and gets no 401 to react to — a session
 * idle past the 5-minute token lifetime would reconnect with a long-dead token and be
 * rejected forever. See `createAuthedProvider` in `yjsProvider.ts`.
 *
 * Shares `isRefreshing` with the interceptor so a reconnect loop cannot stampede
 * `/api/login/refresh`; concurrent callers get the currently-stored token instead.
 */
export async function refreshAccessToken(): Promise<string | null> {
  const state = useTokenState.getState();
  if (isRefreshing) return state.accessToken ?? null;

  isRefreshing = true;
  try {
    return await attemptRefresh(state.authContext || getActiveAuthContext() || undefined);
  } finally {
    isRefreshing = false;
  }
}

/** Response interceptor: on 401 attempts token refresh, queues concurrent requests, retries with new token or rejects. */
api.interceptors.response.use(
  (response: AxiosResponse) => {
    // Any answer at all means the server is back.
    if (useServerStatusState.getState().unavailable) useServerStatusState.getState().setUnavailable(false);
    return response;
  },
  async (error) => {
    // No response, or a 503 with no JSON error body, is the proxy answering for a dead backend.
    // A 503 carrying a `code` (e.g. PAYMENTS_DISABLED) is the app talking and is not an outage.
    const noReply = !error.response && error.code === 'ERR_NETWORK';
    const proxy503 = error.response?.status === 503 && !error.response?.data?.code;
    if (noReply || proxy503) useServerStatusState.getState().setUnavailable(true);

    const originalRequest = error.config;
    if (!originalRequest) return Promise.reject(error);

    // If 401 and we haven't tried refresh yet, try refresh
    if (error.response?.status === 401) {
      if (!isRefreshing) {
        isRefreshing = true;
        const contextHeader = originalRequest?.headers?.['X-Auth-Context'] || useTokenState.getState().authContext || getActiveAuthContext();
        let newToken: string | null = null;
        try {
          newToken = await attemptRefresh(contextHeader);
        } finally {
          // Always release the lock + drain the queue — otherwise one failed/slow
          // refresh leaves isRefreshing=true and every later 401'd request queues
          // forever (the payment-confirm hang).
          isRefreshing = false;
          pendingRequests.forEach((cb) => cb(newToken));
          pendingRequests = [];
        }

        if (newToken) {
          // retry original request with new token
          originalRequest.headers = originalRequest.headers || {};
          originalRequest.headers['Authorization'] = `Bearer ${newToken}`;
          return axios(originalRequest);
        }

        // no new token -> reject and let caller handle (likely redirect to login)
        return Promise.reject(error);
      }

      // If a refresh is already in progress, queue the request
      return new Promise((resolve, reject) => {
        pendingRequests.push(async (token?: string | null) => {
          if (token) {
            originalRequest.headers = originalRequest.headers || {};
            originalRequest.headers['Authorization'] = `Bearer ${token}`;
            try {
              const resp = await axios(originalRequest);
              resolve(resp);
            } catch (e) {
              reject(e);
            }
          } else {
            reject(error);
          }
        });
      });
    }

    return Promise.reject(error);
  }
);

export default api;
