// Checks the lawyer's side of a hand-paid refund: the amount and where to send it, Copy, and
// "I have paid this refund", including the refusal when the refund can't be marked yet, then
// waiting to be seen on the network, the confirmations, and the record of who did what.

import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ThemeProvider } from '@mui/material';
import api from '../../components/Utils/apiClient';
import RefundPayPanel, { type RelayedRefund } from '../../components/Admin/RefundPayPanel';
import { lightTheme } from '../../theme';

jest.mock('../../components/Utils/apiClient', () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn() },
  extractApiError: (e: { response?: { data?: { error?: string } } }) => e?.response?.data?.error ?? 'failed',
  extractApiErrorCode: (e: { response?: { data?: { code?: string } } }) => e?.response?.data?.code,
}));

const mockedPost = (api as unknown as { post: jest.Mock }).post;

const base: RelayedRefund = {
  id: 7,
  slot_id: 42,
  status: 'pending',
  amount_sats: 50_000,
  original_rail: 'onchain',
  refund_destination: 'xbt1qdestination',
  settled_at: null,
  relayed: true,
};

const renderPanel = (
  overrides: Partial<RelayedRefund> = {},
  props: { onSettled?: jest.Mock; onClose?: jest.Mock; onMessageClient?: jest.Mock } = {},
) =>
  render(
    <ThemeProvider theme={lightTheme}>
      <RefundPayPanel
        refund={{ ...base, ...overrides }}
        clientName="Maria Santos"
        onSettled={props.onSettled ?? jest.fn()}
        onClose={props.onClose}
        onMessageClient={props.onMessageClient}
      />
    </ThemeProvider>,
  );

const FORBIDDEN = /confirmed|verified|received/i;
const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
const TXID = '3f9a1cdeadbeef00112233445566778899aabbccddeeff00112233445566c21e';
const ADDRESS = 'xbt1q7k2m8v4n9p3r5t7w0y2a4c6e8g0j2l4n6q8s9f2m';
const PAID = 'I have paid this refund';

describe('RefundPayPanel', () => {
  beforeEach(() => mockedPost.mockReset());

  it('shows what is owed, the destination and both steps', () => {
    renderPanel();
    expect(screen.getByText('Refund owed')).toBeInTheDocument();
    expect(screen.getByText('50,000 sats')).toBeInTheDocument();
    expect(screen.getByText('xbt1qdestination')).toBeInTheDocument();
    expect(screen.getByText('Copy what Maria Santos gave and pay it from your own wallet or node.')).toBeInTheDocument();
    expect(screen.getByText('Once the payment has left your wallet, tell Maria Santos.')).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(FORBIDDEN);
  });

  it('says an on-chain refund is watched', () => {
    renderPanel();
    expect(screen.getByText("MoreInLaw will watch for the payment to Maria Santos's address and tell you both when it confirms.")).toBeInTheDocument();
  });

  it('says a Lightning refund is not checked', () => {
    renderPanel({ original_rail: 'lightning' });
    expect(screen.getByText('MoreInLaw does not check Lightning payments. Pressing this tells Maria Santos you paid.')).toBeInTheDocument();
    expect(screen.queryByText(/will watch for the payment/)).not.toBeInTheDocument();
  });

  it('copies the destination', async () => {
    const user = userEvent.setup();
    const writeText = jest.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
    renderPanel();
    await user.click(screen.getByRole('button', { name: 'Copy' }));
    expect(writeText).toHaveBeenCalledWith('xbt1qdestination');
  });

  it('marks it as paid', async () => {
    const onSettled = jest.fn();
    const marked = { ...base, status: 'marked_paid', marked_paid_at: '2026-11-12T10:00:00Z' };
    mockedPost.mockResolvedValueOnce({ data: marked });
    renderPanel({}, { onSettled });

    await userEvent.click(screen.getByRole('button', { name: PAID }));

    expect(mockedPost).toHaveBeenCalledWith('/db_api/refund/7/mark-paid');
    await waitFor(() => expect(onSettled).toHaveBeenCalledWith(marked));
  });

  it('explains a refusal and keeps the panel', async () => {
    const onSettled = jest.fn();
    mockedPost.mockRejectedValueOnce({ response: { status: 409, data: { error: 'no', code: 'REFUND_NOT_PAYABLE' } } });
    renderPanel({}, { onSettled });

    await userEvent.click(screen.getByRole('button', { name: PAID }));

    expect(await screen.findByText("This refund can't be marked as paid right now. Reopen it to see where it stands.")).toBeInTheDocument();
    expect(onSettled).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: PAID })).toBeInTheDocument();
  });

  it('says the client has not given a destination yet, with nothing to press', () => {
    renderPanel({ refund_destination: null, status: 'needs_client_destination' });
    expect(screen.getByText('Maria Santos has not said where to send it yet. You will be told when they do.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: PAID })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Copy' })).not.toBeInTheDocument();
  });

  it('waits to see a marked-paid refund on the network, with nothing left to press', () => {
    renderPanel({ status: 'marked_paid', marked_paid_at: hoursAgo(1) });
    expect(screen.getByText(/You marked this refund paid on .*\. Waiting to see it on the network\./)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: PAID })).not.toBeInTheDocument();
    expect(screen.queryByText(/Not seen on the network yet/)).not.toBeInTheDocument();
  });

  it('says it was not seen after 24 hours and offers Message', async () => {
    const onMessageClient = jest.fn();
    renderPanel({ status: 'marked_paid', marked_paid_at: hoursAgo(25) }, { onMessageClient });
    expect(screen.getByText(/Not seen on the network yet\. Check that your wallet sent it to the address above/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Message' }));
    expect(onMessageClient).toHaveBeenCalled();
  });

  it('shows the confirmations, the transaction and any shortfall', () => {
    renderPanel({
      status: 'confirming',
      refund_destination: ADDRESS,
      refund_txid: TXID,
      refund_received_sats: 49_000,
      refund_confirmations: 2,
      refund_confirmations_required: 3,
    });
    expect(screen.getByRole('img', { name: '2 of 3 confirmations' })).toBeInTheDocument();
    expect(screen.getByText('3f9a1c…c21e')).toBeInTheDocument();
    expect(screen.getByText('Going to xbt1q7k2…9f2m')).toBeInTheDocument();
    expect(screen.getByText('Received 49,000 of 50,000 sats.')).toBeInTheDocument();
  });

  it('says a Lightning refund was marked as sent once settled', () => {
    renderPanel({ status: 'settled', original_rail: 'lightning', settled_at: '2026-11-12T10:00:00Z' });
    expect(screen.getByText(/You marked this refund as sent/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: PAID })).not.toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(FORBIDDEN);
  });

  it('says Refunded with the transaction once the network confirmed it', () => {
    renderPanel({ status: 'settled', refund_txid: TXID, settled_at: '2026-11-12T15:02:00Z' });
    expect(screen.getByText('Refunded.')).toBeInTheDocument();
    expect(screen.getByText('3f9a1c…c21e')).toBeInTheDocument();
  });

  it('records who did what and when, only for steps that happened', () => {
    renderPanel({
      status: 'settled',
      refund_txid: TXID,
      destination_given_at: '2026-11-11T13:58:00Z',
      marked_paid_at: '2026-11-11T14:20:00Z',
      settled_at: '2026-11-11T15:02:00Z',
    });
    expect(screen.getByText('Record')).toBeInTheDocument();
    expect(screen.getByText(/Destination given by Maria Santos · /)).toBeInTheDocument();
    expect(screen.getByText(/Marked paid by you · /)).toBeInTheDocument();
    expect(screen.getByText(/Confirmed on the network · /)).toBeInTheDocument();
  });

  it('leaves out record lines for steps that have not happened', () => {
    renderPanel({ destination_given_at: '2026-11-11T13:58:00Z' });
    expect(screen.getByText(/Destination given by Maria Santos · /)).toBeInTheDocument();
    expect(screen.queryByText(/Marked paid by you/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Confirmed on the network/)).not.toBeInTheDocument();
  });

  it('offers Close only when given one', async () => {
    const onClose = jest.fn();
    const { unmount } = renderPanel({}, { onClose });
    await userEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalled();
    unmount();
    renderPanel();
    expect(screen.queryByRole('button', { name: 'Close' })).not.toBeInTheDocument();
  });
});
