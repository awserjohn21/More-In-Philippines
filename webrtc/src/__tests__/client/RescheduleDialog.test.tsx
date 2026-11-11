import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import RescheduleDialog from '../../components/Client/Calendar/RescheduleDialog';
import api from '../../components/Utils/apiClient';

jest.mock('../../components/Utils/apiClient', () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn() },
  extractApiError: () => 'failed',
}));
jest.mock('../../components/Utils/AlertContext', () => ({ showAlert: jest.fn() }));
jest.mock('../../components/Utils/NostrUtilsGlobal', () => ({ DEFAULT_RELAYS: [] }));
jest.mock('../../components/Client/Calendar/NostrCalendar', () => ({
  fetchLawyerNostrCalendarEvents: jest.fn().mockResolvedValue([]),
}));
jest.mock('../../components/Calendar/useHolidays', () => ({ useHolidays: () => ({ holidays: [] }) }));
jest.mock('../../components/Calendar/timezone', () => ({ detectUserCountry: () => 'PH' }));

const mockGet = api.get as jest.Mock;
const mockPost = api.post as jest.Mock;

// Mon Nov 9 2026, midday. Only Date is faked: timers stay real so user-event and waitFor work.
const NOW = new Date(2026, 10, 9, 12, 0);
const CURRENT = {
  start: new Date(2026, 10, 11, 16, 0),
  end: new Date(2026, 10, 11, 16, 50),
  counterpartName: 'Attorney S. Goodman',
};

function setPhone(isPhone: boolean) {
  (window.matchMedia as jest.Mock).mockImplementation((query: string) => ({
    matches: isPhone,
    media: query,
    onchange: null,
    addListener: jest.fn(),
    removeListener: jest.fn(),
    addEventListener: jest.fn(),
    removeEventListener: jest.fn(),
    dispatchEvent: jest.fn(),
  }));
}

function renderDialog(props: Partial<React.ComponentProps<typeof RescheduleDialog>> = {}) {
  return render(
    <RescheduleDialog
      open
      onClose={jest.fn()}
      slotId={77}
      lawyerId={5}
      onSubmitted={jest.fn()}
      current={CURRENT}
      {...props}
    />,
  );
}

describe('RescheduleDialog (soonest openings)', () => {
  beforeEach(() => {
    jest.useFakeTimers({
      now: NOW,
      doNotFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'setImmediate', 'clearImmediate', 'nextTick', 'queueMicrotask'],
    });
    setPhone(false);
    mockGet.mockResolvedValue({ data: { slots: [], npub: null } });
    mockPost.mockResolvedValue({ data: {} });
  });
  afterEach(() => jest.useRealTimers());

  it('shows which booking is being moved', async () => {
    renderDialog();
    const strip = await screen.findByTestId('reschedule-current');
    expect(strip).toHaveTextContent('Moving from');
    expect(strip).toHaveTextContent('Wed, Nov 11');
    expect(strip).toHaveTextContent('4 PM – 4:50 PM');
    expect(strip).toHaveTextContent('Attorney S. Goodman');
  });

  it('hides the strip when the current time is not known', async () => {
    renderDialog({ current: undefined });
    await screen.findAllByTestId('soonest-card');
    expect(screen.queryByTestId('reschedule-current')).not.toBeInTheDocument();
  });

  it('offers five cards, earliest first, starting tomorrow', async () => {
    renderDialog();
    const cards = await screen.findAllByTestId('soonest-card');
    expect(cards).toHaveLength(5);
    expect(cards[0]).toHaveTextContent('Tomorrow');
    expect(cards[0]).toHaveTextContent('8 AM – 8:50 AM');
    expect(cards[1]).toHaveTextContent('In 2 days');
  });

  it('shows skeletons and keeps Request off while availability loads', async () => {
    mockGet.mockReturnValue(new Promise(() => {}));
    renderDialog();
    expect(await screen.findAllByTestId('soonest-skeleton')).toHaveLength(5);
    expect(screen.getByRole('button', { name: 'Request reschedule' })).toBeDisabled();
  });

  it('keeps Request off until a time is picked, then summarises the pick and sends it', async () => {
    const user = userEvent.setup();
    const onSubmitted = jest.fn();
    renderDialog({ onSubmitted });
    const request = screen.getByRole('button', { name: 'Request reschedule' });
    expect(request).toBeDisabled();
    expect(screen.getByTestId('reschedule-summary')).toHaveTextContent('Choose a time');

    await user.click((await screen.findAllByTestId('soonest-card'))[0]);
    expect(screen.getByTestId('reschedule-summary')).toHaveTextContent('Tue, Nov 10 · 8 AM – 8:50 AM');
    expect(request).toBeEnabled();

    await user.click(request);
    await waitFor(() => expect(mockPost).toHaveBeenCalledTimes(1));
    expect(mockPost).toHaveBeenCalledWith('/db_api/booking/77/reschedule', {
      start_time: new Date(2026, 10, 10, 8, 0).toISOString(),
      end_time: new Date(2026, 10, 10, 8, 50).toISOString(),
    });
    await waitFor(() => expect(onSubmitted).toHaveBeenCalled());
  });

  it('swaps to that day’s times when a calendar day is picked, and back again keeping the pick', async () => {
    const user = userEvent.setup();
    renderDialog();
    await screen.findAllByTestId('soonest-card');

    await user.click(within(screen.getByTestId('reschedule-calendar')).getByText('16'));
    expect(screen.queryAllByTestId('soonest-card')).toHaveLength(0);
    expect(screen.getByTestId('reschedule-summary')).toHaveTextContent('Mon, Nov 16 · now choose a time');

    await user.click(screen.getByRole('button', { name: '10 AM – 10:50 AM' }));
    expect(screen.getByTestId('reschedule-summary')).toHaveTextContent('Mon, Nov 16 · 10 AM – 10:50 AM');

    await user.click(screen.getByRole('button', { name: /Back to soonest openings/ }));
    expect(await screen.findAllByTestId('soonest-card')).toHaveLength(5);
    expect(screen.getByTestId('reschedule-summary')).toHaveTextContent('Mon, Nov 16 · 10 AM – 10:50 AM');
  });

  it('shows an empty state when nothing is open for three months', async () => {
    mockGet.mockResolvedValue({
      data: {
        npub: null,
        slots: [{
          id: 1, lawyer_id: 5, client_id: null, status: 'booked', reason: null,
          start_time: new Date(2026, 10, 9, 0, 0).toISOString(),
          end_time: new Date(2027, 2, 1, 0, 0).toISOString(),
        }],
      },
    });
    renderDialog();
    expect(await screen.findByText('No open times in the next three months.')).toBeInTheDocument();
    expect(screen.getByTestId('reschedule-calendar')).toBeInTheDocument();
  });

  it('lets a lawyer move the booking outright, without the "must accept" note', async () => {
    const user = userEvent.setup();
    renderDialog({ asLawyer: true });
    expect(screen.getByText('Move this booking')).toBeInTheDocument();
    expect(screen.queryByText(/move until your lawyer accepts/)).not.toBeInTheDocument();

    await user.click((await screen.findAllByTestId('soonest-card'))[0]);
    await user.click(screen.getByRole('button', { name: 'Move booking' }));
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/db_api/lawyer/booking/77/reschedule', expect.any(Object)));
  });

  it('tells a client the booking will not move until the lawyer accepts', async () => {
    renderDialog();
    expect(screen.getByText(/move until your lawyer accepts/)).toBeInTheDocument();
  });

  describe('on a phone', () => {
    beforeEach(() => setPhone(true));

    it('opens as a sheet that hides the calendar until Pick another day is pressed', async () => {
      const user = userEvent.setup();
      renderDialog();
      expect(await screen.findAllByTestId('soonest-card')).toHaveLength(5);
      expect(screen.queryByTestId('reschedule-calendar')).not.toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: /Pick another day/ }));
      expect(screen.getByTestId('reschedule-calendar')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Back to soonest openings/ })).toBeInTheDocument();
    });
  });
});
