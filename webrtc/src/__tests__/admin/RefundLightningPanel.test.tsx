// Checks the booking page's steps for the old Lightning refund: it mints an invoice on the client's
// wallet, confirms by pasted preimage, and says plainly when the client has no Lightning address.

import { StrictMode } from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { paywallFetch } from '../../components/Utils/paywallClient';
import { showAlert } from '../../components/Utils/AlertContext';
import RefundLightningPanel from '../../components/Admin/RefundLightningPanel';
import type { RelayedRefund } from '../../components/Admin/RefundPayPanel';

jest.mock('../../components/Utils/paywallClient', () => ({ paywallFetch: jest.fn() }));
jest.mock('../../components/Utils/AlertContext', () => ({ showAlert: jest.fn() }));

const mockedPaywall = paywallFetch as jest.Mock;

const refund: RelayedRefund = {
  id: 7,
  slot_id: 42,
  status: 'pending',
  original_rail: 'lightning',
  amount_sats: 50_000,
  refund_destination: null,
  relayed: false,
};

const answer = (ok: boolean, body: Record<string, unknown>) => ({ ok, json: async () => body });

describe('RefundLightningPanel', () => {
  beforeEach(() => {
    mockedPaywall.mockReset();
    (showAlert as jest.Mock).mockReset();
  });

  it('mints an invoice on the client wallet and shows it', async () => {
    mockedPaywall.mockResolvedValueOnce(answer(true, {
      bolt11: 'lnbc500u1refund', qr_svg: '', verification_method: 'preimage', amount_sats: 50_000,
    }));
    render(<RefundLightningPanel refund={refund} clientName="Maria Santos" onSettled={jest.fn()} />);

    await waitFor(() => expect(mockedPaywall).toHaveBeenCalledWith('/refund/7/mint', { method: 'POST' }));
    expect(await screen.findByDisplayValue('lnbc500u1refund')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Confirm refund with preimage' })).toBeDisabled();
  });

  it('settles on a pasted preimage and tells the page', async () => {
    const onSettled = jest.fn();
    mockedPaywall
      .mockResolvedValueOnce(answer(true, { bolt11: 'lnbc500u1refund', qr_svg: '', verification_method: 'preimage', amount_sats: 50_000 }))
      .mockResolvedValueOnce(answer(true, { status: 'settled' }));
    render(<RefundLightningPanel refund={refund} clientName="Maria Santos" onSettled={onSettled} />);

    await userEvent.type(await screen.findByLabelText(/Payment preimage/), 'ab12');
    await userEvent.click(screen.getByRole('button', { name: 'Confirm refund with preimage' }));

    await waitFor(() => expect(onSettled).toHaveBeenCalledWith(expect.objectContaining({ id: 7, status: 'settled' })));
    expect(mockedPaywall).toHaveBeenLastCalledWith('/refund/7/confirm-preimage', expect.objectContaining({ method: 'POST' }));
    expect(showAlert).toHaveBeenCalledWith('Refund of 50,000 sats confirmed. The client has been notified.', 'success');
  });

  it('asks for the client Lightning address when there is none', async () => {
    mockedPaywall.mockResolvedValueOnce(answer(false, { code: 'REFUND_NO_DESTINATION', error: 'no address' }));
    render(<RefundLightningPanel refund={refund} clientName="Maria Santos" onSettled={jest.fn()} />);

    expect(await screen.findByText(/Maria Santos hasn't saved a Lightning address yet/)).toBeInTheDocument();
  });

  // The dev app runs effects twice; the first run's cleanup used to discard the only mint answer,
  // leaving "Minting an invoice…" on screen for good.
  it('shows the mint answer under StrictMode, minting only once', async () => {
    mockedPaywall.mockResolvedValueOnce(answer(false, { code: 'REFUND_NO_DESTINATION', error: 'no address' }));
    render(
      <StrictMode>
        <RefundLightningPanel refund={refund} clientName="Maria Santos" onSettled={jest.fn()} />
      </StrictMode>,
    );

    expect(await screen.findByText(/Maria Santos hasn't saved a Lightning address yet/)).toBeInTheDocument();
    expect(mockedPaywall).toHaveBeenCalledTimes(1);
  });

  it('mints nothing for a refund already sent', async () => {
    render(<RefundLightningPanel refund={{ ...refund, status: 'settled' }} clientName="Maria Santos" onSettled={jest.fn()} />);

    expect(screen.getByText(/Refund of 50,000 sats sent/)).toBeInTheDocument();
    expect(mockedPaywall).not.toHaveBeenCalled();
  });
});
