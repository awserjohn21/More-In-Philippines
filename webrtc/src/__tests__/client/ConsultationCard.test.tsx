import { act, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ThemeProvider } from '@mui/material';
import { ConsultationCard, type Consultation } from '../../components/Client/Home';
import { lightTheme } from '../../theme';

jest.mock('nostr-tools', () => ({
  SimplePool: jest.fn().mockImplementation(() => ({ subscribeMany: jest.fn(), close: jest.fn() })),
  nip19: { decode: jest.fn(() => ({ type: 'npub', data: 'pk' })) },
}));
jest.mock('../../components/Utils/NostrUtilsGlobal', () => ({
  DEFAULT_RELAYS: [],
  fetchMetadataMany: jest.fn(() => new Promise(() => {})),
}));
jest.mock('../../components/Utils/apiClient', () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn() },
}));
// config/api.ts reads import.meta.env, which ts-jest cannot transform.
jest.mock('../../config/api', () => ({ PAYWALL_SERVER_URL: 'http://localhost:8084' }));
// @event-calendar/core is Svelte ESM that Jest cannot parse.
jest.mock('../../components/Calendar/AppCalendar', () => ({ __esModule: true, default: () => null }));
// Pulls in an AudioWorklet noise suppressor that jsdom lacks.
jest.mock('../../components/Video/JoinSessionPreview', () => ({ __esModule: true, default: () => null }));

const NOW = new Date(2026, 10, 9, 11, 20);
const START = new Date(2026, 10, 9, 12, 0);

const base: Consultation = {
  id: 'b1',
  slotId: 1,
  lawyerId: '7',
  lawyerNpub: null,
  lawyerName: 'Saul Goodman',
  date: '11/09/2026',
  time: '12:00 PM',
  startTime: START.toISOString(),
  duration: 50,
  status: 'upcoming',
  room: 'room-1',
};

const refund = (overrides: Partial<NonNullable<Consultation['pendingRefund']>> = {}): NonNullable<Consultation['pendingRefund']> => ({
  id: 7, status: 'needs_client_destination', amountSats: 50_000, originalRail: 'onchain',
  refundDestination: null, settledAt: null, relayed: true, ...overrides,
});

const renderCard = (overrides: Partial<Consultation> = {}) =>
  render(
    <MemoryRouter>
      <ThemeProvider theme={lightTheme}>
        <ConsultationCard consultation={{ ...base, ...overrides }} />
      </ThemeProvider>
    </MemoryRouter>,
  );

describe('ConsultationCard', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(NOW);
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('says when Join unlocks instead of a bare "Not yet time"', () => {
    renderCard();
    expect(screen.getByRole('button', { name: /Join opens at 11:55\s?AM/ })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Not yet time' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Join opens at/ })).toHaveAccessibleDescription(
      'You can join from 5 minutes before the start.',
    );
  });

  it('labels the time and channel facts', () => {
    renderCard();
    expect(screen.getByText('Time')).toBeInTheDocument();
    expect(screen.getByText('Channel')).toBeInTheDocument();
    expect(screen.getByText('Virtual Room')).toBeInTheDocument();
  });

  it('shows a countdown, a readable day and the time as a range', () => {
    renderCard();
    expect(screen.getByRole('status')).toHaveTextContent('Starts in 40 min');
    expect(screen.getByText('Today')).toBeInTheDocument();
    expect(screen.getByText('Mon, Nov 9')).toBeInTheDocument();
    expect(screen.getByText(/^12:00\s?(PM\s?)?–\s?12:50\s?PM$/)).toBeInTheDocument();
    expect(screen.queryByText('11/09/2026')).not.toBeInTheDocument();
  });

  it('keeps the countdown current as time passes', () => {
    renderCard();
    act(() => { jest.advanceTimersByTime(10 * 60 * 1000); });
    expect(screen.getByRole('status')).toHaveTextContent('Starts in 30 min');
  });

  it('enables Join now when the session is ready and has a room', () => {
    jest.setSystemTime(new Date(2026, 10, 9, 11, 56));
    renderCard({ status: 'ready' });
    expect(screen.getByRole('button', { name: 'Join now' })).toBeEnabled();
    expect(screen.getByText('Ready to join')).toBeInTheDocument();
  });

  it('keeps Join off for a ready session with no room yet', () => {
    renderCard({ status: 'ready', room: undefined });
    expect(screen.getByRole('button', { name: 'Join now' })).toBeDisabled();
  });

  it('offers Reschedule and a separate Cancel while the booking can change', () => {
    // Two days out: outside the 36-hour cutoff, Cancel is open.
    renderCard({ startTime: new Date(2026, 10, 11, 12, 0).toISOString() });
    expect(screen.getByRole('button', { name: 'Reschedule' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeEnabled();
  });

  it('names when Cancel closes while it still works', () => {
    renderCard({ startTime: new Date(2026, 10, 12, 12, 0).toISOString() });
    expect(screen.getByText(/^Cancel by Wed, Nov 11, 12:00\sAM\.$/)).toBeInTheDocument();
    expect(screen.queryByTestId('LockOutlinedIcon')).not.toBeInTheDocument();
  });

  it('gives the closing rule with a lock, not a deadline, once Cancel is locked', () => {
    renderCard();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
    expect(screen.getByText('Cancelling closes 36 hours before the consultation.')).toBeInTheDocument();
    expect(screen.getByTestId('LockOutlinedIcon')).toBeInTheDocument();
    expect(screen.queryByText(/^Cancel by/)).not.toBeInTheDocument();
  });

  it('locks Reschedule while a request is waiting on the lawyer', () => {
    renderCard({ pendingReschedule: { id: 5, requestedStartTime: START.toISOString(), requestedEndTime: START.toISOString() } });
    expect(screen.getByRole('button', { name: 'Reschedule pending' })).toBeDisabled();
    expect(screen.getByText('Reschedule requested')).toBeInTheDocument();
  });

  it('falls back to "Not yet time" and the stored date when the start instant is missing', () => {
    renderCard({ startTime: undefined });
    expect(screen.getByRole('button', { name: 'Not yet time' })).toBeDisabled();
    expect(screen.getByText('11/09/2026')).toBeInTheDocument();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('shows no actions on a completed consultation', () => {
    renderCard({ status: 'completed' });
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(within(document.body).getByText('Saul Goodman')).toBeInTheDocument();
  });

  // A paid booking is final; only a payment still confirming on the network is unconfirmed.
  it('labels a booking whose payment is still confirming', () => {
    renderCard({ status: 'pending_verification' });
    expect(screen.getByRole('button', { name: 'Waiting for your payment to confirm' })).toBeDisabled();
    expect(screen.queryByText(/Pending verification/)).not.toBeInTheDocument();
  });

  it('says Refunded once the refund is settled', () => {
    renderCard({ status: 'cancelled', pendingRefund: refund({ status: 'settled' }) });
    expect(screen.getByText('Refunded')).toBeInTheDocument();
    expect(screen.queryByText('Refund pending')).not.toBeInTheDocument();
  });

  it('points to My Consultations while the refund needs a destination', () => {
    renderCard({ status: 'cancelled', pendingRefund: refund() });
    expect(screen.getByText('Refund pending')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Say where to send your refund' })).toBeInTheDocument();
  });

  it('adds no link for a refund the app verifies itself', () => {
    renderCard({ status: 'cancelled', pendingRefund: refund({ relayed: false }) });
    expect(screen.getByText('Refund pending')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Say where to send your refund' })).not.toBeInTheDocument();
  });
});
