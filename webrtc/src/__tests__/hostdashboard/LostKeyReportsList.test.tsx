import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

import api from '../../components/Utils/apiClient';
import LostKeyReportsList from '../../components/SuperAdmin/LostKeyReports/LostKeyReportsList';

const mockNavigate = jest.fn();
jest.mock('react-router-dom', () => ({
  ...jest.requireActual('react-router-dom'),
  useNavigate: () => mockNavigate,
}));
jest.mock('../../components/Utils/apiClient', () => ({
  __esModule: true,
  default: { get: jest.fn() },
  extractApiError: jest.fn(() => 'server said no'),
}));
jest.mock('../../components/SuperAdmin/hostChrome', () => ({
  HostPageHeader: ({ title }: { title: string }) => <h1>{title}</h1>,
}));

const mockedApi = api as unknown as { get: jest.Mock };

const row = (over: Record<string, unknown> = {}) => ({
  id: 1,
  user_id: 10,
  lawyer_name: 'Atty Lost',
  current_npub: 'npub1currentcurrentcurrent',
  reported_npub: 'npub1reportedreportedreported',
  reported_at: '2026-10-01T10:00:00Z',
  status: 'pending',
  decided_at: null,
  decided_by: null,
  new_npub: null,
  decision_note: null,
  ...over,
});

function renderList() {
  return render(
    <MemoryRouter>
      <LostKeyReportsList />
    </MemoryRouter>
  );
}

describe('LostKeyReportsList', () => {
  beforeEach(() => {
    mockNavigate.mockReset();
    mockedApi.get.mockReset();
    mockedApi.get.mockResolvedValue({ data: [row()] });
  });

  it('loads pending reports first and opens one for review', async () => {
    renderList();
    expect(await screen.findByText('Atty Lost')).toBeInTheDocument();
    expect(mockedApi.get).toHaveBeenCalledWith(
      '/api/superadmin/lawyers/lost_key_reports',
      { params: { status: 'pending' } }
    );
    fireEvent.click(screen.getByRole('button', { name: 'Review' }));
    expect(mockNavigate).toHaveBeenCalledWith('/superadmin/lawyers/lost-keys/1');
  });

  it('asks for the approved and declined groups when those filters are picked', async () => {
    renderList();
    await screen.findByText('Atty Lost');

    mockedApi.get.mockResolvedValue({ data: [row({ id: 2, status: 'moved', lawyer_name: 'Atty Moved' })] });
    fireEvent.click(screen.getByRole('button', { name: 'Approved' }));
    expect(await screen.findByText('Atty Moved')).toBeInTheDocument();
    expect(screen.getByText('Moved to new key')).toBeInTheDocument();
    expect(mockedApi.get).toHaveBeenLastCalledWith(
      '/api/superadmin/lawyers/lost_key_reports',
      { params: { status: 'approved' } }
    );

    mockedApi.get.mockResolvedValue({ data: [] });
    fireEvent.click(screen.getByRole('button', { name: 'Declined' }));
    await waitFor(() =>
      expect(mockedApi.get).toHaveBeenLastCalledWith(
        '/api/superadmin/lawyers/lost_key_reports',
        { params: { status: 'declined' } }
      )
    );
    expect(await screen.findByText('No declined reports.')).toBeInTheDocument();
  });

  it('shows the server error', async () => {
    mockedApi.get.mockRejectedValue(new Error('boom'));
    renderList();
    expect(await screen.findByText('server said no')).toBeInTheDocument();
  });
});
