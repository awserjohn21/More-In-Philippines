import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

import api from '../../components/Utils/apiClient';
import LostKeyReportDetail from '../../components/SuperAdmin/LostKeyReports/LostKeyReportDetail';

const mockNavigate = jest.fn();
jest.mock('react-router-dom', () => ({
  ...jest.requireActual('react-router-dom'),
  useNavigate: () => mockNavigate,
}));
jest.mock('../../components/Utils/apiClient', () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn() },
  extractApiError: jest.fn(() => 'This report was already decided'),
}));
jest.mock('../../components/Utils/AlertContext', () => ({ showAlert: jest.fn() }));
jest.mock('../../components/SuperAdmin/hostChrome', () => ({
  HostPageHeader: ({ title, right }: { title: string; right?: React.ReactNode }) => (
    <header>
      <h1>{title}</h1>
      {right}
    </header>
  ),
  SectionRule: ({ label }: { label: string }) => <h2>{label}</h2>,
}));

const mockedApi = api as unknown as { get: jest.Mock; post: jest.Mock };

function detail(over: Record<string, unknown> = {}) {
  return {
    id: 5,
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
    affected: {
      upcoming_bookings: [
        { slot_id: 1, client_id: 2, start_time: '2026-11-01T09:00:00Z', end_time: '2026-11-01T10:00:00Z', status: 'booked' },
      ],
      payments: { pending_slots: 2, open_refunds: 1 },
      open_chats: 3,
    },
    audit: [
      {
        id: 1, occurred_at: '2026-10-01T10:00:01Z', event_type: 'auth.lost_device_reported',
        severity: 'warning', message: 'User reported a lost device', actor_npub: null, actor_role: 'lawyer',
      },
    ],
    link_candidates: [
      { npub: 'npub1newkeynewkeynewkey', name: 'Atty Lost', submission_id: 9, submitted_at: '2026-10-02T00:00:00Z' },
    ],
    ...over,
  };
}

function renderPage(data = detail()) {
  mockedApi.get.mockResolvedValue({ data });
  return render(
    <MemoryRouter initialEntries={['/superadmin/lawyers/lost-keys/5']}>
      <Routes>
        <Route path="/superadmin/lawyers/lost-keys/:id" element={<LostKeyReportDetail />} />
      </Routes>
    </MemoryRouter>
  );
}

describe('LostKeyReportDetail', () => {
  beforeEach(() => {
    mockNavigate.mockReset();
    mockedApi.get.mockReset();
    mockedApi.post.mockReset();
  });

  it('shows what the report touches, the audit trail and the link candidates', async () => {
    renderPage();
    expect(await screen.findByText('Atty Lost', { selector: 'h1' })).toBeInTheDocument();
    expect(screen.getByText(/Upcoming bookings/)).toBeInTheDocument();
    expect(screen.getByText(/Open chats/)).toBeInTheDocument();
    expect(screen.getByText('User reported a lost device')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Review & link/ }));
    expect(mockNavigate).toHaveBeenCalledWith('/superadmin/lawyers/npub1newkeynewkeynewkey');
  });

  it('reinstates after confirming, sending the optional note', async () => {
    renderPage();
    await screen.findByText('Atty Lost', { selector: 'h1' });
    mockedApi.post.mockResolvedValue({ data: { ...detail(), status: 'reinstated' } });

    fireEvent.click(screen.getByRole('button', { name: 'Reinstate key' }));
    expect(within(screen.getByRole('dialog')).getByText(/the lawyer verifies again in VD/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Note (optional)'), { target: { value: ' my mistake ' } });
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Reinstate key' }));

    await waitFor(() =>
      expect(mockedApi.post).toHaveBeenCalledWith(
        '/api/superadmin/lawyers/lost_key_reports/5/reinstate',
        { note: 'my mistake' }
      )
    );
  });

  it('declines, and shows the server error inside the dialog when it was already decided', async () => {
    renderPage();
    await screen.findByText('Atty Lost', { selector: 'h1' });
    mockedApi.post.mockRejectedValue(new Error('409'));

    fireEvent.click(screen.getByRole('button', { name: 'Decline' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Decline report' }));

    expect(await screen.findByText('This report was already decided')).toBeInTheDocument();
    expect(mockedApi.post).toHaveBeenCalledWith(
      '/api/superadmin/lawyers/lost_key_reports/5/decline',
      { note: undefined }
    );
  });

  it('offers no actions once the report is decided', async () => {
    renderPage(detail({ status: 'moved', new_npub: 'npub1newkeynewkeynewkey', decided_at: '2026-10-03T00:00:00Z' }));
    await screen.findByText('Atty Lost', { selector: 'h1' });
    expect(screen.queryByRole('button', { name: 'Reinstate key' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Decline' })).not.toBeInTheDocument();
    expect(screen.getAllByText(/Moved to new key/).length).toBeGreaterThan(0);
  });
});
