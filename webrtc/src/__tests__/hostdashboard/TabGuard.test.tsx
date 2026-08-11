import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';

import api from '../../components/Utils/apiClient';
import TabGuard from '../../components/Routes/TabGuard';
import { useTabPermissionState } from '../../components/States/TabPermissionStates';
import { setActiveAuthContext } from '../../components/Utils/AuthContext';

jest.mock('../../components/Utils/apiClient', () => ({
  __esModule: true,
  default: { get: jest.fn() },
  extractApiError: jest.fn(() => 'error'),
}));

const mockedApi = api as unknown as { get: jest.Mock };

function LocationDisplay() {
  const location = useLocation();
  return <div data-testid="location">{location.pathname}</div>;
}

function renderGuard() {
  return render(
    <MemoryRouter initialEntries={['/superadmin/lawyers/some-npub']}>
      <LocationDisplay />
      <Routes>
        <Route
          path="/superadmin/lawyers/:npub"
          element={
            <TabGuard tabKey="lawyers">
              <div>Lawyer detail content</div>
            </TabGuard>
          }
        />
      </Routes>
    </MemoryRouter>
  );
}

describe('TabGuard', () => {
  beforeEach(() => {
    mockedApi.get.mockReset();
    useTabPermissionState.getState().reset();
    setActiveAuthContext('paralegal');
  });

  it('renders neither children nor a redirect while the matrix is loading', async () => {
    // Deferred, not permanently-unsettled -- see the identical note in SuperAdminMain's test:
    // the store's single-flight `inflight` guard is module-scope and would otherwise wedge
    // every later test in this file into a permanent loading state.
    let resolveRequest: (value: unknown) => void = () => {};
    mockedApi.get.mockReturnValue(
      new Promise((resolve) => {
        resolveRequest = resolve;
      })
    );

    renderGuard();

    expect(screen.queryByText('Lawyer detail content')).not.toBeInTheDocument();
    expect(screen.queryByText(/tab not available/i)).not.toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent('/superadmin/lawyers/some-npub');

    resolveRequest({ data: { tab_keys: [] } });
    await waitFor(() => expect(useTabPermissionState.getState().status).toBe('ready'));
  });

  it('renders children once the tab is granted', async () => {
    mockedApi.get.mockResolvedValue({ data: { tab_keys: ['lawyers'] } });

    renderGuard();

    expect(await screen.findByText('Lawyer detail content')).toBeInTheDocument();
  });

  it('renders a standalone denial panel, not a redirect, when the tab is not granted', async () => {
    mockedApi.get.mockResolvedValue({ data: { tab_keys: ['badge'] } });

    renderGuard();

    expect(await screen.findByText(/tab not available/i)).toBeInTheDocument();
    expect(screen.queryByText('Lawyer detail content')).not.toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent('/superadmin/lawyers/some-npub');
  });

  it('shows an error state, not a denial, when the fetch fails', async () => {
    mockedApi.get.mockRejectedValue(new Error('network down'));

    renderGuard();

    expect(await screen.findByText('error')).toBeInTheDocument();
    expect(screen.queryByText(/tab not available/i)).not.toBeInTheDocument();
  });
});
