// Checks the phone app's consultation card: the refund chip reads "Refunded" once settled, opening
// the card shows the refund panel only for a refund the lawyer pays by hand, and a ready session
// sends the client to the app's Dashboard rather than into a room this frame cannot run.

import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { ThemeProvider } from '@mui/material';
import EmbedConsultationCard from '../../components/Client/EmbedConsultationCard';
import type { Consultation } from '../../components/Client/Home';
import { embedTheme } from '../../theme';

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

const base: Consultation = {
  id: 'b1',
  slotId: 1,
  lawyerId: '7',
  lawyerNpub: 'npub1saul',
  lawyerName: 'Saul Goodman',
  date: '11/09/2026',
  time: '12:00 PM',
  startTime: new Date(2026, 10, 9, 12, 0).toISOString(),
  duration: 50,
  status: 'cancelled',
  room: 'room-1',
};

const refund = (overrides: Partial<NonNullable<Consultation['pendingRefund']>> = {}): NonNullable<Consultation['pendingRefund']> => ({
  id: 7, status: 'needs_client_destination', amountSats: 50_000, originalRail: 'onchain',
  refundDestination: null, settledAt: null, relayed: true, ...overrides,
});

const renderCard = (overrides: Partial<Consultation> = {}) =>
  render(
    <MemoryRouter initialEntries={['/app/consultations']}>
      <ThemeProvider theme={embedTheme}>
        <EmbedConsultationCard consultation={{ ...base, ...overrides }} />
      </ThemeProvider>
    </MemoryRouter>,
  );

const open = () => userEvent.click(screen.getByRole('button', { name: /Saul Goodman/ }));

describe('EmbedConsultationCard', () => {
  afterEach(() => localStorage.clear());

  it('sends a ready session to the Dashboard instead of offering Join', async () => {
    renderCard({ status: 'ready' });
    await open();
    expect(screen.getByText('Join from your Dashboard.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /join/i })).not.toBeInTheDocument();
  });

  it('shows the refund panel when opened', async () => {
    renderCard({ pendingRefund: refund() });
    await open();
    expect(screen.getByText('Refund pending')).toBeInTheDocument();
    expect(screen.getByLabelText('Refund address')).toBeInTheDocument();
  });

  it('says Refunded once settled', async () => {
    renderCard({ pendingRefund: refund({ status: 'settled', refundDestination: 'xbt1q' }) });
    await open();
    expect(screen.getByText('Refunded')).toBeInTheDocument();
  });

  it('names when Cancel closes on a booking that can still be cancelled', async () => {
    renderCard({ status: 'upcoming', startTime: new Date(Date.now() + 10 * 86_400_000).toISOString() });
    await open();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeEnabled();
    expect(screen.getByText(/^Cancel by \w{3}, \w{3} \d{1,2}, \d{1,2}:\d{2}\s[AP]M\.$/)).toBeInTheDocument();
    expect(screen.getByTestId('AccessTimeOutlinedIcon')).toBeInTheDocument();
  });

  it('shows the closing rule with a lock on a booking that can no longer be cancelled', async () => {
    renderCard({ status: 'upcoming', startTime: new Date(Date.now() + 3_600_000).toISOString() });
    await open();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
    expect(screen.getByText('Cancelling closes 36 hours before the consultation.')).toBeInTheDocument();
    expect(screen.getByTestId('LockOutlinedIcon')).toBeInTheDocument();
  });

  it('adds no panel for a refund the app verifies itself', async () => {
    renderCard({ pendingRefund: refund({ relayed: false }) });
    await open();
    expect(screen.getByText('Refund pending')).toBeInTheDocument();
    expect(screen.queryByLabelText('Refund address')).not.toBeInTheDocument();
  });
});
