import api from '../../components/Utils/apiClient';
import { useServerStatusState } from '../../components/States/ServerStatusState';

type Handler = { rejected: (e: unknown) => Promise<unknown>; fulfilled: (r: unknown) => unknown };
const handlers = (api.interceptors.response as unknown as { handlers: Handler[] }).handlers.filter(Boolean);
const run = (err: unknown) => handlers[0].rejected(err).catch(() => undefined);
const config = { headers: {} };

describe('apiClient server-status detection', () => {
  beforeEach(() => useServerStatusState.setState({ unavailable: false }));

  it('flags a request that never reached the server', async () => {
    await run({ config, code: 'ERR_NETWORK', message: 'Network Error' });
    expect(useServerStatusState.getState().unavailable).toBe(true);
  });

  it('flags a bare proxy 503', async () => {
    await run({ config, response: { status: 503, data: '<html>Service Unavailable</html>' } });
    expect(useServerStatusState.getState().unavailable).toBe(true);
  });

  it('ignores a 503 the app itself sent with an error code', async () => {
    await run({ config, response: { status: 503, data: { error: 'off', code: 'PAYMENTS_DISABLED' } } });
    expect(useServerStatusState.getState().unavailable).toBe(false);
  });

  it('ignores ordinary errors', async () => {
    await run({ config, response: { status: 404, data: {} } });
    expect(useServerStatusState.getState().unavailable).toBe(false);
  });

  it('clears again on the next good response', () => {
    useServerStatusState.setState({ unavailable: true });
    handlers[0].fulfilled({ status: 200 });
    expect(useServerStatusState.getState().unavailable).toBe(false);
  });
});
