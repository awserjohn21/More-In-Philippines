import api from '../../components/Utils/apiClient';
import { useTabPermissionState } from '../../components/States/TabPermissionStates';
import { useTokenState } from '../../components/States/AuthStates';
import { setActiveAuthContext } from '../../components/Utils/AuthContext';

// Mock the shared API client so store tests can control the /api/tab_permissions/me outcome.
jest.mock('../../components/Utils/apiClient', () => ({
  __esModule: true,
  default: { get: jest.fn() },
  extractApiError: jest.fn((err: unknown) => (err instanceof Error ? err.message : 'error')),
}));

const mockedApi = api as unknown as { get: jest.Mock };

describe('useTabPermissionState', () => {
  beforeEach(() => {
    mockedApi.get.mockReset();
    useTabPermissionState.getState().reset();
    setActiveAuthContext('super_admin');
  });

  it('goes idle -> loading -> ready with the eligible subset of the server response', async () => {
    mockedApi.get.mockResolvedValue({
      data: { tab_keys: ['lawyers', 'certifications', 'badge'] },
    });

    const loadPromise = useTabPermissionState.getState().load();
    expect(useTabPermissionState.getState().status).toBe('loading');

    await loadPromise;

    expect(useTabPermissionState.getState().status).toBe('ready');
    expect(useTabPermissionState.getState().tabKeys.sort()).toEqual(
      ['badge', 'certifications', 'lawyers'].sort()
    );
  });

  it('filters out a tab key outside the ceiling for the active role even if the server returns it', async () => {
    setActiveAuthContext('tech_admin');
    // `accounts` is super_admin-only under TAB_ELIGIBILITY -- a stale/tampered server response
    // including it for tech_admin must never leak into the client-visible tabKeys.
    mockedApi.get.mockResolvedValue({ data: { tab_keys: ['tickets', 'accounts'] } });

    await useTabPermissionState.getState().load();

    expect(useTabPermissionState.getState().tabKeys).toEqual(['tickets']);
  });

  it('does not fire a second request while one is already in flight', async () => {
    let resolveRequest: (value: unknown) => void = () => {};
    mockedApi.get.mockReturnValue(
      new Promise((resolve) => {
        resolveRequest = resolve;
      })
    );

    const first = useTabPermissionState.getState().load();
    const second = useTabPermissionState.getState().load();

    resolveRequest({ data: { tab_keys: [] } });
    await Promise.all([first, second]);

    expect(mockedApi.get).toHaveBeenCalledTimes(1);
  });

  it('does not refetch when already ready for the same context, but does on force', async () => {
    mockedApi.get.mockResolvedValue({ data: { tab_keys: ['lawyers'] } });
    await useTabPermissionState.getState().load();
    expect(mockedApi.get).toHaveBeenCalledTimes(1);

    await useTabPermissionState.getState().load();
    expect(mockedApi.get).toHaveBeenCalledTimes(1);

    await useTabPermissionState.getState().load({ force: true });
    expect(mockedApi.get).toHaveBeenCalledTimes(2);
  });

  it('goes to an error state on rejection, never collapsing into ready+[]', async () => {
    mockedApi.get.mockRejectedValue(new Error('network down'));

    await useTabPermissionState.getState().load();

    const state = useTabPermissionState.getState();
    expect(state.status).toBe('error');
    expect(state.error).toBe('network down');
    expect(state.tabKeys).toEqual([]);
  });

  it('invalidate() forces the next load() to refetch', async () => {
    mockedApi.get.mockResolvedValue({ data: { tab_keys: ['lawyers'] } });
    await useTabPermissionState.getState().load();
    expect(mockedApi.get).toHaveBeenCalledTimes(1);

    useTabPermissionState.getState().invalidate();
    await useTabPermissionState.getState().load();
    expect(mockedApi.get).toHaveBeenCalledTimes(2);
  });

  it('reset() clears tabKeys back to empty and status to idle', async () => {
    mockedApi.get.mockResolvedValue({ data: { tab_keys: ['lawyers'] } });
    await useTabPermissionState.getState().load();
    expect(useTabPermissionState.getState().tabKeys).toEqual(['lawyers']);

    useTabPermissionState.getState().reset();

    expect(useTabPermissionState.getState()).toMatchObject({
      tabKeys: [],
      status: 'idle',
      error: null,
      loadedForContext: null,
    });
  });

  it('a role switch via setAuthContext invalidates the store', async () => {
    mockedApi.get.mockResolvedValue({ data: { tab_keys: ['lawyers'] } });
    await useTabPermissionState.getState().load();
    expect(useTabPermissionState.getState().status).toBe('ready');

    useTokenState.getState().setAuthContext('paralegal');

    expect(useTabPermissionState.getState().status).toBe('idle');
  });

  it('clearAccessToken() resets the store even without a setAuthContext call', async () => {
    mockedApi.get.mockResolvedValue({ data: { tab_keys: ['lawyers'] } });
    useTokenState.getState().setAccessToken('a-token');
    await useTabPermissionState.getState().load();
    expect(useTabPermissionState.getState().tabKeys).toEqual(['lawyers']);

    useTokenState.getState().clearAccessToken();

    expect(useTabPermissionState.getState()).toMatchObject({ tabKeys: [], status: 'idle' });
  });
});
