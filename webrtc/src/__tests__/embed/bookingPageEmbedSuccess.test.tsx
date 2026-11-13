import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { addDays } from 'date-fns';

import BookingPage from '../../components/Client/BookingPage';
import api from '../../components/Utils/apiClient';

const mockNavigate = jest.fn();
jest.mock('react-router-dom', () => ({
  ...jest.requireActual('react-router-dom'),
  useNavigate: () => mockNavigate,
}));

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
jest.mock('../../components/Utils/NostrUtilsGlobal', () => ({
  __esModule: true,
  DEFAULT_RELAYS: [],
  convertToHex: (npub: string) => `hex-${npub}`,
  fetchMetadata: jest.fn(() => Promise.resolve({ display_name: 'Atty. Reyes', picture: '' })),
}));
jest.mock('../../hooks/useChat', () => ({
  __esModule: true,
  useChat: () => ({ messages: [], sendMessage: jest.fn(), status: 'idle' }),
}));
jest.mock('../../components/Chat/AttachmentPicker', () => ({ __esModule: true, AttachmentPicker: () => null }));
jest.mock('../../components/Chat/AttachmentBubble', () => ({ __esModule: true, AttachmentBubble: () => null }));
jest.mock('../../components/Client/Calendar/PaymentModal', () => ({
  __esModule: true,
  default: ({ onPaymentSuccess }: { onPaymentSuccess: (paid?: unknown) => Promise<void> }) => (
    <>
      <button onClick={() => void onPaymentSuccess()}>finish payment</button>
      <button onClick={() => void onPaymentSuccess({ amountSats: 1000, paidVia: 'lightning' })}>finish bitcoin payment</button>
    </>
  ),
}));
jest.mock('../../components/Client/Calendar/MiniCalendar', () => ({
  __esModule: true,
  default: ({ onSelectDate }: { onSelectDate: (d: Date) => void }) => (
    <button onClick={() => onSelectDate(addDays(new Date(), 2))}>pick day</button>
  ),
}));
jest.mock('../../components/Client/Calendar/NostrCalendar', () => ({
  __esModule: true,
  fetchLawyerNostrCalendarEvents: () => Promise.resolve([]),
}));
jest.mock('../../components/Calendar/useHolidays', () => ({ __esModule: true, useHolidays: () => ({ holidays: [] }) }));
jest.mock('../../components/Calendar/timezone', () => ({ __esModule: true, detectUserCountry: () => 'PH' }));

const lawyer = { id: '3', name: 'Atty. Reyes', image: '', npub: 'npub1atty' };

async function bookAt(path: string, finish = 'finish payment') {
  (api as unknown as { get: jest.Mock }).get.mockImplementation((url: string) =>
    Promise.resolve({ data: url.startsWith('/db_api/lawyer_unavailable_slots/') ? { slots: [], npub: { npub: 'npub1atty' } } : [] }),
  );
  render(
    <MemoryRouter initialEntries={[{ pathname: path, state: { lawyer } }]}>
      <Routes>
        <Route path="/app/book/:lawyerId" element={<BookingPage />} />
        <Route path="/book/:lawyerId" element={<BookingPage />} />
      </Routes>
    </MemoryRouter>,
  );
  fireEvent.click(await screen.findByText('pick day'));
  const slotButtons = (await screen.findAllByRole('button')).filter((b) => /\d{1,2}:\d{2}/.test(b.textContent ?? ''));
  fireEvent.click(slotButtons[0]);
  fireEvent.click(screen.getByRole('button', { name: /Continue/ }));
  fireEvent.click(await screen.findByText(finish));
}

describe('BookingPage after a successful booking', () => {
  beforeEach(() => {
    mockNavigate.mockReset();
    localStorage.clear();
  });

  it('under /app goes to the confirmation sheet with the toast text for the list', async () => {
    await bookAt('/app/book/3');
    await screen.findByText('finish payment');
    expect(mockNavigate).toHaveBeenCalledWith(
      expect.stringContaining('booking-done'),
      { state: expect.objectContaining({ title: "You're booked", notice: "You're booked." }) },
    );
  });

  it('under /app lists who, when and what was paid after a Bitcoin payment', async () => {
    await bookAt('/app/book/3', 'finish bitcoin payment');
    expect(mockNavigate).toHaveBeenCalledWith(
      expect.stringContaining('booking-done'),
      {
        state: expect.objectContaining({
          title: "You're booked",
          message: 'A receipt has been sent and your consultation is on the calendar.',
          rows: [
            { label: 'With', value: 'Atty. Reyes' },
            { label: 'When', value: expect.stringMatching(/\d{1,2}:\d{2}/) },
            { label: 'Paid', value: '1,000 sats · Lightning' },
          ],
        }),
      },
    );
  });

  it('on the normal site shows the inline confirmation and does not navigate', async () => {
    await bookAt('/book/3');
    expect(await screen.findByText('Booking confirmed')).toBeInTheDocument();
    expect(mockNavigate).not.toHaveBeenCalled();
  });
});
