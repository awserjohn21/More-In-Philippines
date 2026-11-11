/**
 * BookingPage reached by URL alone, with no lawyer handed over in `location.state`.
 *
 * The regression this guards: every caller inside the app navigates with
 * `state: { lawyer }`, so the page took that as given and rendered "No attorney selected.
 * Please start booking again from the Dashboard." for anyone who arrived any other way.
 * The pro-bono approval notification is exactly that case — it carries only an approval
 * flag and the lawyer's id — so the whole point of that flow ("pick a time and the code is applied for you")
 * landed on a dead end telling the client to start over. A reloaded or shared /book/:id
 * link had the same problem.
 *
 * The existing notification test asserted `navigate` was called with the right arguments
 * and stopped there, which is why nothing caught it: the bug was entirely in the
 * destination.
 */
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

import BookingPage from '../../components/Client/BookingPage';
import api from '../../components/Utils/apiClient';

jest.mock('../../components/Utils/apiClient', () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn() },
  extractApiError: jest.fn(() => 'error'),
  extractApiErrorCode: jest.fn(() => undefined),
}));

jest.mock('../../components/Utils/AuthContext', () => ({
  __esModule: true,
  getActiveAuthContext: () => 'client',
  getNamespacedAccountInfo: () => ({ npub: 'npub1client', pubkey: 'clienthex' }),
}));

jest.mock('../../components/Utils/AlertContext', () => ({
  __esModule: true,
  showAlert: jest.fn(),
  showConfirm: jest.fn(() => Promise.resolve(true)),
}));

// Nostr metadata supplies the display fields once the npub is known.
jest.mock('../../components/Utils/NostrUtilsGlobal', () => ({
  __esModule: true,
  DEFAULT_RELAYS: [],
  convertToHex: (npub: string) => `hex-${npub}`,
  fetchMetadata: jest.fn(() => Promise.resolve({ display_name: 'Atty. Reyes', picture: '' })),
}));

// Everything below is inert scaffolding for this page — chat, attachments, the payment
// step and the relay-backed calendar are all covered by their own suites.
jest.mock('../../hooks/useChat', () => ({
  __esModule: true,
  useChat: () => ({ messages: [], sendMessage: jest.fn(), status: 'idle' }),
}));
jest.mock('../../components/Chat/AttachmentPicker', () => ({
  __esModule: true,
  AttachmentPicker: () => null,
}));
jest.mock('../../components/Chat/AttachmentBubble', () => ({
  __esModule: true,
  AttachmentBubble: () => null,
}));
jest.mock('../../components/Client/Calendar/PaymentModal', () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock('../../components/Client/Calendar/MiniCalendar', () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock('../../components/Client/Calendar/NostrCalendar', () => ({
  __esModule: true,
  fetchLawyerNostrCalendarEvents: () => Promise.resolve([]),
}));
jest.mock('../../components/Calendar/useHolidays', () => ({
  __esModule: true,
  useHolidays: () => ({ holidays: [] }),
}));
jest.mock('../../components/Calendar/timezone', () => ({
  __esModule: true,
  detectUserCountry: () => 'PH',
}));

const mockedApi = api as unknown as { get: jest.Mock };

const DEAD_END = /No attorney selected|couldn't find that attorney|couldn’t find that attorney/i;

/** Only the endpoints this page calls on mount; `lawyers` is the one under test. */
function mockEndpoints(lawyers: { id: number; npub: string }[]) {
  mockedApi.get.mockImplementation((url: string) => {
    if (url === '/db_api/lawyers') return Promise.resolve({ data: lawyers });
    if (url.startsWith('/db_api/lawyer_unavailable_slots/')) {
      return Promise.resolve({ data: { slots: [], npub: { npub: 'npub1atty' } } });
    }
    if (url.startsWith('/screening/pro-bono-availability/')) {
      return Promise.resolve({ data: { lawyer_badged: true } });
    }
    if (url.startsWith('/db_api/get_my_bookings/')) return Promise.resolve({ data: [] });
    if (url === '/probono/codes') {
      return Promise.resolve({
        data: [{ id: 1, lawyer_id: 3, valid_month: 10, valid_year: 2026, is_used: false, code: 'ABCD-EFGH-JKMN-PQRS' }],
      });
    }
    return Promise.resolve({ data: {} });
  });
}

/** Renders at /book/3 with whatever `location.state` the caller would have passed. */
function renderAt(state: unknown, search = '') {
  return render(
    <MemoryRouter initialEntries={[{ pathname: '/book/3', search, state }]}>
      <Routes>
        <Route path="/book/:lawyerId" element={<BookingPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('BookingPage reached without a lawyer in location.state', () => {
  beforeEach(() => {
    mockedApi.get.mockReset();
    localStorage.clear();
  });

  it('resolves the lawyer from the URL when the pro-bono notification sends no lawyer', async () => {
    mockEndpoints([{ id: 3, npub: 'npub1atty' }]);

    renderAt({ proBonoApproved: true });

    // The name proves it resolved id -> npub -> kind-0 metadata. It renders in more than
    // one place (header and booking summary), so this asserts presence, not uniqueness.
    expect((await screen.findAllByText('Atty. Reyes')).length).toBeGreaterThan(0);
    expect(screen.queryByText(DEAD_END)).not.toBeInTheDocument();
  });

  it('fetches the reserved code from the server and offers to apply it', async () => {
    mockEndpoints([{ id: 3, npub: 'npub1atty' }]);

    renderAt({ proBonoApproved: true });

    expect(await screen.findByText(/Pro bono approved/)).toBeInTheDocument();
    expect(mockedApi.get).toHaveBeenCalledWith('/probono/codes', { params: { lawyer_id: 3 } });
  });

  it("applies the reserved code from the approval's chat link, which carries no router state", async () => {
    mockEndpoints([{ id: 3, npub: 'npub1atty' }]);

    renderAt(undefined, '?probono=1');

    expect(await screen.findByText(/Pro bono approved/)).toBeInTheDocument();
    expect(mockedApi.get).toHaveBeenCalledWith('/probono/codes', { params: { lawyer_id: 3 } });
  });

  it('looks up no code for a plain link', async () => {
    mockEndpoints([{ id: 3, npub: 'npub1atty' }]);

    renderAt(undefined);

    expect((await screen.findAllByText('Atty. Reyes')).length).toBeGreaterThan(0);
    expect(mockedApi.get).not.toHaveBeenCalledWith('/probono/codes', expect.anything());
  });

  it('resolves the lawyer for a plain shared or reloaded link with no state at all', async () => {
    mockEndpoints([{ id: 3, npub: 'npub1atty' }]);

    renderAt(undefined);

    expect((await screen.findAllByText('Atty. Reyes')).length).toBeGreaterThan(0);
    expect(screen.queryByText(DEAD_END)).not.toBeInTheDocument();
  });

  it('still refuses an id that matches no lawyer, rather than pretending', async () => {
    mockEndpoints([{ id: 99, npub: 'npub1someoneelse' }]);

    renderAt({ proBonoApproved: true });

    expect(await screen.findByText(DEAD_END)).toBeInTheDocument();
  });

  it('prefers the handed-over lawyer and does not look one up', async () => {
    mockEndpoints([{ id: 3, npub: 'npub1atty' }]);

    renderAt({ lawyer: { id: '3', name: 'Atty. From The Card', npub: 'npub1atty' } });

    expect((await screen.findAllByText('Atty. From The Card')).length).toBeGreaterThan(0);
    await waitFor(() => {
      expect(mockedApi.get).not.toHaveBeenCalledWith('/db_api/lawyers');
    });
  });
});
