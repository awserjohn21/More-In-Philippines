// Confirms the pro-bono expiry chip is actually mounted in the lawyer top bar. Its own
// behaviour (wording, urgency, the panel) is covered by ProBonoExpiryChip's tests; if this one
// fails, the chip exists but never reaches a lawyer's screen.

import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ThemeProvider } from '@mui/material';

import LawyerTopBar from '../../components/Admin/LawyerTopBar';
import { lightTheme } from '../../theme';
import { fetchRetentionPolicyOrDefault, listScreeningSubmissions } from '../../components/Screening/screeningApi';
import { ScreeningSubmission } from '../../components/Screening/types';

jest.mock('../../components/Chat/chatLogoutGuard', () => ({ confirmLogoutClearsChat: jest.fn() }));
jest.mock('react-router-dom', () => ({
  ...jest.requireActual('react-router-dom'),
  useNavigate: () => jest.fn(),
}));
jest.mock('../../components/Utils/apiClient', () => ({
  __esModule: true,
  default: { get: jest.fn().mockResolvedValue({ data: {} }), post: jest.fn() },
}));
jest.mock('../../components/Utils/NostrUtilsGlobal', () => ({
  fetchMetadata: jest.fn().mockResolvedValue({ display_name: 'Lawyer Alice' }),
  convertToHex: jest.fn().mockReturnValue('pubkey-hex'),
}));
jest.mock('../../components/Admin/useLawyerNotifications', () => ({
  useLawyerNotifications: () => ({
    items: [], loading: false, total: 0, bookings: 0, proBono: 0, referrals: 0,
    refresh: jest.fn(), dismiss: jest.fn(), dismissAll: jest.fn(),
  }),
}));
jest.mock('../../components/Screening/screeningApi', () => ({
  listScreeningSubmissions: jest.fn(),
  fetchRetentionPolicyOrDefault: jest.fn(),
}));

const mockedList = listScreeningSubmissions as jest.MockedFunction<typeof listScreeningSubmissions>;
const mockedPolicy = fetchRetentionPolicyOrDefault as jest.MockedFunction<typeof fetchRetentionPolicyOrDefault>;

const approved = (over: Partial<ScreeningSubmission>): ScreeningSubmission => ({
  id: 1,
  client_id: 49,
  lawyer_id: 30,
  certificate_key: 'pro-bono-uploads/abc.jpg',
  status: 'approved',
  created_at: '2026-08-20T10:00:00Z',
  form_data: { a: 1 },
  ...over,
});

it('mounts the pro-bono expiry chip in the top bar', async () => {
  mockedPolicy.mockResolvedValue({ enabled: true, retention_days: 7 });
  mockedList.mockResolvedValue([approved({ form_soft_deleted_at: '2026-11-01T00:00:00Z' })]);

  render(
    <ThemeProvider theme={lightTheme}>
      <MemoryRouter>
        <LawyerTopBar activeTab="home" />
      </MemoryRouter>
    </ThemeProvider>,
  );

  expect(await screen.findByText(/expire/)).toBeInTheDocument();
});
