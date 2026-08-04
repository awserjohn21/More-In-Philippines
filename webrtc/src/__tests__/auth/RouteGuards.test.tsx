import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';

import api from '../../components/Utils/apiClient';
import ProtectedRoute from '../../components/Routes/ProtectedRoute';
import GuestOnlyRoute from '../../components/Routes/GuestOnlyRoute';

// Mock the shared API client so route guard tests can control auth verification outcomes.
jest.mock('../../components/Utils/apiClient', () => ({
  __esModule: true,
  default: {
    get: jest.fn(),
  },
}));

// ProtectedRoute imports these for its silent-reauth fallback (super_admin/tech_admin/
// paralegal only — never exercised by the client/lawyer cases below), but each one pulls
// in real nostr-tools -> @noble/curves, which ships ESM and Jest can't parse. Stub them out.
jest.mock('../../components/Utils/superAdminSilentAuth', () => ({
  silentSuperAdminLogin: jest.fn(),
}));
jest.mock('../../components/Utils/techAdminSilentAuth', () => ({
  silentTechAdminLogin: jest.fn(),
}));
jest.mock('../../components/Utils/paralegalSilentAuth', () => ({
  silentParalegalLogin: jest.fn(),
}));

// Reuse one typed API mock so each test only sets the verification result it cares about.
const mockedApi = api as unknown as { get: jest.Mock };

// Show the current route so redirect assertions can verify where the guard sent the user.
function LocationDisplay() {
  const location = useLocation();
  return <div data-testid="location">{location.pathname}</div>;
}

describe('Auth route guards', () => {
  beforeEach(() => {
    // Reset shared mock state so each test starts with a fresh auth check.
    mockedApi.get.mockReset();
  });

  it('renders protected content when bearer verification succeeds', async () => {
    // Arrange a successful bearer check, then confirm the protected route stays rendered.
    mockedApi.get.mockResolvedValue({ data: { message: 'Authorized access' } });

    render(
      <MemoryRouter initialEntries={['/home']}>
        <Routes>
          <Route
            path="/home"
            element={
              <ProtectedRoute fallbackPath="/login">
                <div>Protected home</div>
              </ProtectedRoute>
            }
          />
          <Route path="/login" element={<div>Login page</div>} />
        </Routes>
      </MemoryRouter>
    );

    // Protected content should be rendered for an authorized user.
    expect(await screen.findByText('Protected home')).toBeInTheDocument();
  });

  it('redirects protected content to the fallback when bearer verification fails', async () => {
    // Arrange a failed bearer check, then verify the protected route redirects to login.
    mockedApi.get.mockRejectedValue(new Error('unauthorized'));

    render(
      <MemoryRouter initialEntries={['/home']}>
        <Routes>
          <Route
            path="/home"
            element={
              <ProtectedRoute fallbackPath="/login">
                <div>Protected home</div>
              </ProtectedRoute>
            }
          />
          <Route path="/login" element={<><div>Login page</div><LocationDisplay /></>} />
        </Routes>
      </MemoryRouter>
    );

    // The guard should send the user to the fallback path.
    await waitFor(() => {
      expect(screen.getByTestId('location')).toHaveTextContent('/login');
    });
  });

  it('renders guest-only content when bearer verification fails', async () => {
    // Arrange a failed bearer check, then confirm the guest-only page still renders.
    mockedApi.get.mockRejectedValue(new Error('unauthorized'));

    render(
      <MemoryRouter initialEntries={['/login']}>
        <Routes>
          <Route
            path="/login"
            element={
              <GuestOnlyRoute fallbackPath="/home">
                <div>Guest login</div>
              </GuestOnlyRoute>
            }
          />
          <Route path="/home" element={<div>Home page</div>} />
        </Routes>
      </MemoryRouter>
    );

    // Guest content should stay visible for an unauthenticated user.
    expect(await screen.findByText('Guest login')).toBeInTheDocument();
  });

  it('redirects guest-only content away when bearer verification succeeds', async () => {
    // Arrange a successful bearer check, then verify the guest-only page redirects away.
    mockedApi.get.mockResolvedValue({ data: { message: 'Authorized access' } });

    render(
      <MemoryRouter initialEntries={['/login']}>
        <Routes>
          <Route
            path="/login"
            element={
              <GuestOnlyRoute fallbackPath="/home">
                <div>Guest login</div>
              </GuestOnlyRoute>
            }
          />
          <Route path="/home" element={<><div>Home page</div><LocationDisplay /></>} />
        </Routes>
      </MemoryRouter>
    );

    // Authorized users should be redirected to the fallback path.
    await waitFor(() => {
      expect(screen.getByTestId('location')).toHaveTextContent('/home');
    });
  });

  it('sends an approved lawyer from /admin to /admin/dashboard', async () => {
    // Regression case: approved lawyers must keep landing on their dashboard.
    mockedApi.get.mockResolvedValue({ data: { role: 'lawyer', approval_status: 'approved' } });

    render(
      <MemoryRouter initialEntries={['/admin']}>
        <Routes>
          <Route
            path="/admin"
            element={
              <GuestOnlyRoute fallbackPath="/admin/dashboard">
                <div>Login page</div>
              </GuestOnlyRoute>
            }
          />
          <Route path="/admin/dashboard" element={<><div>Dashboard</div><LocationDisplay /></>} />
          <Route path="/profile" element={<><div>Profile</div><LocationDisplay /></>} />
        </Routes>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByTestId('location')).toHaveTextContent('/admin/dashboard');
    });
  });

  it('sends a pending lawyer from /admin to /profile instead of /admin/dashboard', async () => {
    // A non-approved lawyer sent to /admin/dashboard would just bounce straight back here
    // via ProtectedRoute's own approval check — /profile is the non-looping landing spot.
    mockedApi.get.mockResolvedValue({ data: { role: 'lawyer', approval_status: 'pending' } });

    render(
      <MemoryRouter initialEntries={['/admin']}>
        <Routes>
          <Route
            path="/admin"
            element={
              <GuestOnlyRoute fallbackPath="/admin/dashboard">
                <div>Login page</div>
              </GuestOnlyRoute>
            }
          />
          <Route path="/admin/dashboard" element={<><div>Dashboard</div><LocationDisplay /></>} />
          <Route path="/profile" element={<><div>Profile</div><LocationDisplay /></>} />
        </Routes>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByTestId('location')).toHaveTextContent('/profile');
    });
  });

  it('sends a rejected lawyer from /admin to /profile instead of /admin/dashboard', async () => {
    mockedApi.get.mockResolvedValue({ data: { role: 'lawyer', approval_status: 'rejected' } });

    render(
      <MemoryRouter initialEntries={['/admin']}>
        <Routes>
          <Route
            path="/admin"
            element={
              <GuestOnlyRoute fallbackPath="/admin/dashboard">
                <div>Login page</div>
              </GuestOnlyRoute>
            }
          />
          <Route path="/admin/dashboard" element={<><div>Dashboard</div><LocationDisplay /></>} />
          <Route path="/profile" element={<><div>Profile</div><LocationDisplay /></>} />
        </Routes>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByTestId('location')).toHaveTextContent('/profile');
    });
  });
});