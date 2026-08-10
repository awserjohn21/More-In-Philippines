import { PAYWALL_SERVER_URL } from '../../config/api';
import { useTokenState } from '../States/AuthStates';

/**
 * `fetch` wrapper for the paywall service that attaches the same Bearer access token
 * `apiClient.ts` uses for the main backend. The paywall previously accepted every call
 * unauthenticated; call sites should switch to this as each endpoint starts requiring auth.
 */

export function paywallFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const token = useTokenState.getState().accessToken;
  const headers = new Headers(init.headers);
  if (token) {
    headers.set('Authorization', 'Bearer ${token}');
  }
  return fetch(`${PAYWALL_SERVER_URL}${path}`, { ...init, headers });
}
