// Checks the client's refund panel: the named step for each refund status, giving and changing
// where the refund goes, waiting to see the payment on the network, the confirmations and the
// "seen" toast, the Okay that hides a sent refund for good in this browser, and that a refund the
// app verifies itself (the old Lightning flow) shows no panel at all.

import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { ThemeProvider } from '@mui/material';
import api from '../../components/Utils/apiClient';
import RefundPanel from '../../components/Client/RefundPanel';
import type { Consultation } from '../../components/Client/Home';
import { lightTheme } from '../../theme';

jest.mock('../../components/Utils/apiClient', () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn() },
  extractApiError: (e: { response?: { data?: { error?: string } } }) => e?.response?.data?.error ?? 'failed',
  extractApiErrorCode: (e: { response?: { data?: { code?: string } } }) => e?.response?.data?.code,
}));

const mockedPost = (api as unknown as { post: jest.Mock }).post;

type Refund = NonNullable<Consultation['pendingRefund']>;
const base: Refund = {
  id: 7,
  status: 'needs_client_destination',
  amountSats: 50_000,
  originalRail: 'onchain',
  refundDestination: null,
  settledAt: null,
  relayed: true,
};

const panel = (overrides: Partial<Refund> = {}, onChanged = jest.fn()) => (
  <MemoryRouter>
    <ThemeProvider theme={lightTheme}>
      <RefundPanel refund={{ ...base, ...overrides }} lawyerName="Reyes" lawyerNpub="npub1reyes" onChanged={onChanged} />
    </ThemeProvider>
  </MemoryRouter>
);

const renderPanel = (overrides: Partial<Refund> = {}, onChanged = jest.fn()) => render(panel(overrides, onChanged));

const FORBIDDEN = /confirmed|verified|received/i;
const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
const TXID = '3f9a1cdeadbeef00112233445566778899aabbccddeeff00112233445566c21e';
const ADDRESS = 'xbt1q7k2m8v4n9p3r5t7w0y2a4c6e8g0j2l4n6q8s9f2m';

describe('RefundPanel', () => {
  beforeEach(() => mockedPost.mockReset());
  afterEach(() => localStorage.clear());

  it('shows nothing for a refund the app verifies itself', () => {
    const { container } = renderPanel({ relayed: false });
    expect(container).toBeEmptyDOMElement();
  });

  it('shows nothing for a cancelled refund', () => {
    const { container } = renderPanel({ status: 'cancelled' });
    expect(container).toBeEmptyDOMElement();
  });

  it('names every step and marks the current one', () => {
    renderPanel();
    expect(screen.getByText('Where to send it')).toBeInTheDocument();
    expect(screen.getByText('Atty. Reyes sends it')).toBeInTheDocument();
    expect(screen.getByText('Refund sent')).toBeInTheDocument();
    expect(screen.getByText('Where to send it').closest('[aria-current="step"]')).not.toBeNull();
  });

  it('asks where to send it while no destination is given', () => {
    renderPanel();
    expect(screen.getByText(/Refund of/)).toHaveTextContent('Refund of 50,000 sats');
    expect(screen.getByLabelText('Refund address')).toHaveValue('');
    expect(screen.getByRole('button', { name: 'Send to Atty. Reyes' })).toBeDisabled();
    expect(screen.getByText('What happens next')).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(FORBIDDEN);
  });

  it('asks for a Lightning invoice when the client paid over Lightning', () => {
    renderPanel({ originalRail: 'lightning' });
    expect(screen.getByLabelText('Lightning invoice')).toBeInTheDocument();
    expect(screen.getByText('An invoice for exactly 50,000 sats.')).toBeInTheDocument();
  });

  it('says the payment is still confirming, and still takes the destination', () => {
    renderPanel({ status: 'awaiting_original_confirmation' });
    expect(screen.getByText('Waiting for your payment to confirm.')).toBeInTheDocument();
    expect(screen.getByLabelText('Refund address')).toBeInTheDocument();
  });

  it('saves the destination and reloads', async () => {
    const onChanged = jest.fn();
    mockedPost.mockResolvedValueOnce({ data: { id: 7, status: 'pending' } });
    renderPanel({}, onChanged);

    await userEvent.type(screen.getByLabelText('Refund address'), 'xbt1qdest');
    await userEvent.click(screen.getByRole('button', { name: 'Send to Atty. Reyes' }));

    expect(mockedPost).toHaveBeenCalledWith('/db_api/refund/7/destination', { destination: 'xbt1qdest' });
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
  });

  it('refuses a destination with spaces without asking the server', async () => {
    renderPanel();
    await userEvent.type(screen.getByLabelText('Refund address'), 'xbt1 qdest');
    await userEvent.click(screen.getByRole('button', { name: 'Send to Atty. Reyes' }));

    expect(mockedPost).not.toHaveBeenCalled();
    expect(screen.getByText('Enter it without spaces, up to 512 characters.')).toBeInTheDocument();
  });

  it("shows the server's refusal of a destination", async () => {
    mockedPost.mockRejectedValueOnce({ response: { status: 400, data: { error: 'bad', code: 'INVALID_DESTINATION' } } });
    renderPanel();
    await userEvent.type(screen.getByLabelText('Refund address'), 'x');
    await userEvent.click(screen.getByRole('button', { name: 'Send to Atty. Reyes' }));

    expect(await screen.findByText('Enter it without spaces, up to 512 characters.')).toBeInTheDocument();
  });

  it('shows the stored destination while waiting for the lawyer, and lets it be changed', async () => {
    renderPanel({ status: 'pending', refundDestination: 'xbt1qstored' });
    expect(screen.getByText('Waiting for Atty. Reyes to send it.')).toBeInTheDocument();
    expect(screen.getByText('xbt1qstored')).toBeInTheDocument();
    expect(screen.getByText('Atty. Reyes sends it').closest('[aria-current="step"]')).not.toBeNull();

    await userEvent.click(screen.getByRole('button', { name: 'Change' }));
    expect(screen.getByLabelText('Refund address')).toHaveValue('xbt1qstored');
    expect(document.body.textContent).not.toMatch(FORBIDDEN);
  });

  it('says the lawyer marked it as sent, and Okay hides it for good', async () => {
    const first = renderPanel({ status: 'settled', refundDestination: 'xbt1qstored', settledAt: '2026-11-12T10:00:00Z' });
    expect(screen.getByText(/Atty\. Reyes marked your refund of 50,000 sats as sent/)).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(FORBIDDEN);

    await userEvent.click(screen.getByRole('button', { name: 'Okay' }));
    expect(screen.queryByText(/marked your refund/)).not.toBeInTheDocument();

    first.unmount();
    const again = renderPanel({ status: 'settled', refundDestination: 'xbt1qstored' });
    expect(again.container).toBeEmptyDOMElement();
  });

  it('warns that the destination is passed on as typed', () => {
    renderPanel();
    expect(screen.getByText(/Check it carefully\. MoreInLaw passes this to your lawyer exactly as typed/)).toBeInTheDocument();
  });

  it('says an on-chain refund is watched, and a Lightning one is not', () => {
    const first = renderPanel();
    expect(screen.getByText(/MoreInLaw watches for the payment and tells you when it confirms/)).toBeInTheDocument();
    first.unmount();
    renderPanel({ originalRail: 'lightning' });
    expect(screen.queryByText(/MoreInLaw watches for the payment/)).not.toBeInTheDocument();
    expect(screen.getByText(/doesn't watch the payment/)).toBeInTheDocument();
  });

  it('waits to see a marked-paid refund on the network, with the destination and no Change', () => {
    renderPanel({ status: 'marked_paid', refundDestination: ADDRESS, markedPaidAt: hoursAgo(1) });
    expect(screen.getByText(/Atty\. Reyes has marked your refund as paid\. Waiting to see it on the network\./)).toBeInTheDocument();
    expect(screen.getByText(ADDRESS)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Change' })).not.toBeInTheDocument();
    expect(screen.queryByText('Not seen on the network yet.')).not.toBeInTheDocument();
  });

  it('says it was not seen after 24 hours, and offers Message', () => {
    renderPanel({ status: 'marked_paid', refundDestination: ADDRESS, markedPaidAt: hoursAgo(25) });
    expect(screen.getByText('Not seen on the network yet.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Message' })).toBeInTheDocument();
  });

  it('shows the confirmations, the transaction and where it went', () => {
    renderPanel({
      status: 'confirming',
      refundDestination: ADDRESS,
      refundTxid: TXID,
      receivedSats: 50_000,
      confirmations: 1,
      confirmationsRequired: 3,
    });
    expect(screen.getByText(/Sent by Atty\. Reyes/)).toBeInTheDocument();
    expect(screen.getByRole('img', { name: '1 of 3 confirmations' })).toBeInTheDocument();
    expect(screen.getByText(/1 of 3\. Usually done within an hour; you will get an alert\./)).toBeInTheDocument();
    expect(screen.getByText('3f9a1c…c21e')).toBeInTheDocument();
    expect(screen.getByText('Going to xbt1q7k2…9f2m')).toBeInTheDocument();
    expect(screen.queryByText(/Received/)).not.toBeInTheDocument();
  });

  it('says how much arrived when it is less than owed', () => {
    renderPanel({
      status: 'confirming',
      refundDestination: ADDRESS,
      refundTxid: TXID,
      receivedSats: 49_000,
      confirmations: 0,
      confirmationsRequired: 3,
    });
    expect(screen.getByText('Received 49,000 of 50,000 sats.')).toBeInTheDocument();
  });

  it('tells the client, once, when a marked-paid refund is seen on the network', () => {
    const { rerender } = renderPanel({ status: 'marked_paid', refundDestination: ADDRESS, markedPaidAt: hoursAgo(1) });
    expect(screen.queryByRole('status')).not.toBeInTheDocument();

    rerender(panel({ status: 'confirming', refundDestination: ADDRESS, refundTxid: TXID, confirmations: 0, confirmationsRequired: 3 }));
    expect(screen.getByRole('status')).toHaveTextContent("Atty. Reyes's refund payment has been seen on the network. It is confirming.");
  });

  it('shows no toast for a refund that was already confirming when it opened', () => {
    renderPanel({ status: 'confirming', refundDestination: ADDRESS, refundTxid: TXID, confirmations: 1, confirmationsRequired: 3 });
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('says a watched refund has confirmed, with its transaction', () => {
    renderPanel({ status: 'settled', refundDestination: ADDRESS, refundTxid: TXID, settledAt: '2026-11-12T10:00:00Z' });
    expect(screen.getByText("Atty. Reyes's refund of 50,000 sats has confirmed.")).toBeInTheDocument();
    expect(screen.getByText('3f9a1c…c21e')).toBeInTheDocument();
    expect(screen.queryByText(/does not check the payment/)).not.toBeInTheDocument();
  });
});
