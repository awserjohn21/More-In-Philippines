// Checks the lawyer's side of a hand-paid refund: the amount and where to send it, Copy, and
// "I have sent this refund", including the refusal when the refund can't be marked yet.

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
  refund_destination: 'xbt1qdestination',
  settled_at: null,
  relayed: true,
};

const renderPanel = (overrides: Partial<RelayedRefund> = {}, props: { onSettled?: jest.Mock; onClose?: jest.Mock } = {}) =>
  render(
    <ThemeProvider theme={lightTheme}>
      <RefundPayPanel
        refund={{ ...base, ...overrides }}
        clientName="Maria Santos"
        onSettled={props.onSettled ?? jest.fn()}
        onClose={props.onClose}
      />
    </ThemeProvider>,
  );

const FORBIDDEN = /confirmed|verified|received/i;

describe('RefundPayPanel', () => {
  beforeEach(() => mockedPost.mockReset());

  it('shows the amount, the destination and both steps', () => {
    renderPanel();
    expect(screen.getByText('50,000 sats')).toBeInTheDocument();
    expect(screen.getByText('xbt1qdestination')).toBeInTheDocument();
    expect(screen.getByText('Pay from your wallet')).toBeInTheDocument();
    expect(screen.getByText('Mark it as sent')).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(FORBIDDEN);
  });

  it('copies the destination', async () => {
    const user = userEvent.setup();
    const writeText = jest.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
    renderPanel();
    await user.click(screen.getByRole('button', { name: 'Copy' }));
    expect(writeText).toHaveBeenCalledWith('xbt1qdestination');
  });

  it('marks it as sent', async () => {
    const onSettled = jest.fn();
    const settled = { ...base, status: 'settled', settled_at: '2026-11-12T10:00:00Z' };
    mockedPost.mockResolvedValueOnce({ data: settled });
    renderPanel({}, { onSettled });

    await userEvent.click(screen.getByRole('button', { name: 'I have sent this refund' }));

    expect(mockedPost).toHaveBeenCalledWith('/db_api/refund/7/mark-paid');
    await waitFor(() => expect(onSettled).toHaveBeenCalledWith(settled));
  });

  it('explains a refusal and keeps the panel', async () => {
    const onSettled = jest.fn();
    mockedPost.mockRejectedValueOnce({ response: { status: 409, data: { error: 'no', code: 'REFUND_NOT_PAYABLE' } } });
    renderPanel({}, { onSettled });

    await userEvent.click(screen.getByRole('button', { name: 'I have sent this refund' }));

    expect(await screen.findByText("This refund can't be marked as sent right now. Reopen it to see where it stands.")).toBeInTheDocument();
    expect(onSettled).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'I have sent this refund' })).toBeInTheDocument();
  });

  it('says the client has not given a destination yet, with nothing to press', () => {
    renderPanel({ refund_destination: null, status: 'needs_client_destination' });
    expect(screen.getByText('Maria Santos has not said where to send it yet. You will be told when they do.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'I have sent this refund' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Copy' })).not.toBeInTheDocument();
  });

  it('says it was marked as sent once settled', () => {
    renderPanel({ status: 'settled', settled_at: '2026-11-12T10:00:00Z' });
    expect(screen.getByText(/You marked this refund as sent/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'I have sent this refund' })).not.toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(FORBIDDEN);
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
