import axios, { AxiosResponse } from 'axios';
import { API_URL } from '../../config/api';
import { useTokenState } from '../States/AuthStates';
import { getActiveAuthContext } from './AuthContext';

export interface ApiError {
  error: string;
  code?: string;
  details?: Record<string, unknown>;
}

/**
 * Safely extracts a user-facing error message from Axios and unknown errors.
 */
export function extractApiError(err: unknown): string {
  if (axios.isAxiosError(err)) {
    const data = err.response?.data;
    if (typeof data === 'string' && data.trim().length > 0) {
      return data.trim();
    }
    if (data && typeof data === 'object' && 'error' in data) {
      return (data as ApiError).error ?? err.message ?? 'An unexpected error occurred.';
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
api.interceptors.request.use((config: any) => {
  const headerContext = config?.headers?.['X-Auth-Context'];
  const activeContext = headerContext || useTokenState.getState().authContext || getActiveAuthContext();

  if (!config.headers) config.headers = {};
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
async function attemptRefresh(context?: string): Promise<string | null> {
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
  } catch (_err) {
    // refresh failed (refresh cookie expired or invalid)
    useTokenState.getState().clearAccessToken();
    return null;
  }
  return null;
}

/** Response interceptor: on 401 attempts token refresh, queues concurrent requests, retries with new token or rejects. */
api.interceptors.response.use(
  (response: AxiosResponse) => response,
  async (error) => {
    const originalRequest = error.config;
    if (!originalRequest) return Promise.reject(error);

    // If 401 and we haven't tried refresh yet, try refresh
    if (error.response?.status === 401) {
      if (!isRefreshing) {
        isRefreshing = true;
        const contextHeader = originalRequest?.headers?.['X-Auth-Context'] || useTokenState.getState().authContext || getActiveAuthContext();
        const newToken = await attemptRefresh(contextHeader);
        isRefreshing = false;

        // Resolve pending requests
        pendingRequests.forEach((cb) => cb(newToken));
        pendingRequests = [];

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
