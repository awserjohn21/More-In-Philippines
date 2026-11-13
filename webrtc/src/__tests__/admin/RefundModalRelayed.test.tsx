// Checks that the lawyer's Refund dialog in Messages never mints an invoice for a refund paid by
// hand, and shows "I have paid this refund" instead, while the old Lightning refund still mints.

import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ThemeProvider } from '@mui/material';
import api from '../../components/Utils/apiClient';
import { paywallFetch } from '../../components/Utils/paywallClient';
import { showAlert } from '../../components/Utils/AlertContext';
import RefundModal from '../../components/Admin/Messages/RefundModal';
import { lightTheme } from '../../theme';

jest.mock('../../components/Utils/apiClient', () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn() },
  extractApiError: () => 'failed',
  extractApiErrorCode: () => undefined,
}));
jest.mock('../../components/Utils/paywallClient', () => ({ paywallFetch: jest.fn() }));
jest.mock('../../components/Utils/AlertContext', () => ({ showAlert: jest.fn() }));

const mockedApi = api as unknown as { get: jest.Mock; post: jest.Mock };
const mockedPaywall = paywallFetch as jest.Mock;

const owed = (overrides: Record<string, unknown>) => ({
  id: 7,
  slot_id: 42,
  amount_sats: 50_000,
  status: 'pending',
  original_rail: 'onchain',
  destination_lnaddr: null,
  verification_method: null,
  refund_bolt11: null,
  refund_destination: 'xbt1qdestination',
  relayed: true,
  start_time: '2026-11-14T02:00:00Z',
  ...overrides,
});

const renderModal = (onClose = jest.fn()) =>
  render(
    <ThemeProvider theme={lightTheme}>
      <RefundModal open onClose={onClose} peerNpub="npub1maria" clientName="Maria Santos" />
    </ThemeProvider>,
  );

describe('RefundModal', () => {
  beforeEach(() => {
    mockedApi.get.mockReset();
    mockedApi.post.mockReset();
    mockedPaywall.mockReset();
    mockedPaywall.mockResolvedValue({ ok: false, json: async () => ({}) });
  });

  it('never mints for a hand-paid refund and offers to mark it sent', async () => {
    mockedApi.get.mockResolvedValueOnce({ data: [owed({})] });
    renderModal();

    expect(await screen.findByRole('button', { name: 'I have paid this refund' })).toBeInTheDocument();
    expect(screen.getByText('xbt1qdestination')).toBeInTheDocument();
    expect(mockedPaywall).not.toHaveBeenCalled();
    expect(screen.queryByText(/hasn't saved a Lightning/)).not.toBeInTheDocument();
  });

  it('closes with a message once a Lightning refund is marked sent', async () => {
    const onClose = jest.fn();
    mockedApi.get.mockResolvedValueOnce({ data: [owed({ original_rail: 'lightning' })] });
    mockedApi.post.mockResolvedValueOnce({ data: { ...owed({ original_rail: 'lightning' }), status: 'settled' } });
    renderModal(onClose);

    await userEvent.click(await screen.findByRole('button', { name: 'I have paid this refund' }));

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(showAlert).toHaveBeenCalledWith('Refund of 50,000 sats marked as sent. Maria Santos has been told.', 'success');
  });

  it('says an on-chain refund will be watched once marked paid', async () => {
    const onClose = jest.fn();
    mockedApi.get.mockResolvedValueOnce({ data: [owed({})] });
    mockedApi.post.mockResolvedValueOnce({ data: { ...owed({}), status: 'marked_paid' } });
    renderModal(onClose);

    await userEvent.click(await screen.findByRole('button', { name: 'I have paid this refund' }));

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(showAlert).toHaveBeenCalledWith(
      'Refund of 50,000 sats marked as paid. MoreInLaw will tell you both when it confirms.',
      'success',
    );
  });

  it('still mints for the old Lightning refund', async () => {
    mockedApi.get.mockResolvedValueOnce({ data: [owed({ relayed: false, original_rail: 'lightning', refund_destination: null })] });
    renderModal();

    await waitFor(() => expect(mockedPaywall).toHaveBeenCalledWith('/refund/7/mint', { method: 'POST' }));
    expect(screen.queryByRole('button', { name: 'I have paid this refund' })).not.toBeInTheDocument();
  });
});
