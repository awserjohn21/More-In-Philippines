import { act, renderHook, waitFor } from '@testing-library/react';

import api from '../../components/Utils/apiClient';
import { fetchMetadataMany } from '../../components/Utils/NostrUtilsGlobal';
import { useMyConsultations } from '../../components/Client/useMyConsultations';
import { useRealtimeStore, COALESCE_MS } from '../../components/States/RealtimeStore';

jest.mock('../../components/Utils/apiClient', () => ({
  __esModule: true,
  default: { get: jest.fn() },
}));

jest.mock('nostr-tools', () => ({
  nip19: { decode: jest.fn((npub: string) => ({ type: 'npub', data: `pk-${npub}` })) },
}));

jest.mock('../../components/Utils/NostrUtilsGlobal', () => ({
  fetchMetadataMany: jest.fn().mockResolvedValue(new Map()),
}));

const mockedGet = (api as unknown as { get: jest.Mock }).get;
const mockedMany = fetchMetadataMany as jest.Mock;

const upcoming = {
  id: 1, lawyer_id: 7, lawyer_npub: 'npub1lawyer7',
  start_time: '2030-01-01T02:00:00Z', end_time: '2030-01-01T03:00:00Z',
  status: 'booked', reason: null, attorney_confirmed: true,
  pending_reschedule: null, pending_refund: null,
};

const scopesAsked = () =>
  mockedGet.mock.calls.map(([url, config]) => `${url}${config?.params?.scope ? `?${config.params.scope}` : ''}`);

describe('useMyConsultations', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    mockedGet.mockReset();
    mockedMany.mockClear();
    mockedGet.mockImplementation((url: string) => {
      if (url === '/db_api/my_client_bookings/summary') {
        return Promise.resolve({ data: { completed: 0, completed_minutes: 0, cancelled: 0 } });
      }
      return Promise.resolve({ data: url.endsWith('my_client_bookings') ? [upcoming] : [] });
    });
  });

  afterEach(() => {
    useRealtimeStore.getState().reset();
    jest.useRealTimers();
  });

  const bookingChanges = async (id = 1) => {
    await act(async () => {
      useRealtimeStore.getState().bookingChanged(id);
      jest.advanceTimersByTime(COALESCE_MS);
    });
  };

  it('refetches only the active consultations when a booking changes, never the history', async () => {
    renderHook(() => useMyConsultations());
    await waitFor(() => expect(mockedGet).toHaveBeenCalledTimes(1));

    await bookingChanges();

    await waitFor(() => expect(mockedGet).toHaveBeenCalledTimes(2));
    expect(scopesAsked()).toEqual([
      '/db_api/my_client_bookings?active',
      '/db_api/my_client_bookings?active',
    ]);
  });

  it('makes no requests over five minutes without a change', async () => {
    renderHook(() => useMyConsultations());
    await waitFor(() => expect(mockedGet).toHaveBeenCalledTimes(1));

    await act(async () => { jest.advanceTimersByTime(5 * 60_000); });

    expect(mockedGet).toHaveBeenCalledTimes(1);
  });

  it('moves a consultation to Ready as the clock passes the ready window, without a request', async () => {
    jest.setSystemTime(new Date('2030-01-01T01:50:00Z'));
    const { result } = renderHook(() => useMyConsultations());
    await waitFor(() => expect(result.current.consultations[0]?.status).toBe('upcoming'));

    jest.setSystemTime(new Date('2030-01-01T01:56:00Z'));
    await act(async () => { jest.advanceTimersByTime(30_000); });

    expect(result.current.consultations[0].status).toBe('ready');
    expect(mockedGet).toHaveBeenCalledTimes(1);
  });

  it('loads the history and its totals once when asked, while the active list follows changes', async () => {
    mockedGet.mockImplementation((url: string, config?: { params?: Record<string, unknown> }) => {
      if (url === '/db_api/my_client_bookings/summary') {
        return Promise.resolve({ data: { completed: 3, completed_minutes: 150, cancelled: 1 } });
      }
      if (config?.params?.scope === 'active') return Promise.resolve({ data: [upcoming] });
      return Promise.resolve({ data: { items: [], next_cursor: null } });
    });

    const { result } = renderHook(() => useMyConsultations({ history: true }));
    await waitFor(() => expect(result.current.totals).toEqual({ completed: 3, completedMinutes: 150, cancelled: 1 }));

    await bookingChanges();
    await waitFor(() => expect(scopesAsked().filter((s) => s.endsWith('?active'))).toHaveLength(2));
    await bookingChanges();
    await waitFor(() => expect(scopesAsked().filter((s) => s.endsWith('?active'))).toHaveLength(3));

    const asked = scopesAsked();
    expect(asked.filter((s) => s === '/db_api/my_client_bookings/summary')).toHaveLength(1);
    expect(asked.filter((s) => s.endsWith('?completed'))).toHaveLength(1);
    expect(asked.filter((s) => s.endsWith('?cancelled'))).toHaveLength(1);
    expect(mockedGet).toHaveBeenCalledWith('/db_api/my_client_bookings', { params: { scope: 'completed', limit: 20 } });
  });

  it('looks each lawyer up on Nostr once per visit, not on every refresh', async () => {
    renderHook(() => useMyConsultations());
    await waitFor(() => expect(mockedMany).toHaveBeenCalledTimes(1));

    await bookingChanges();
    await waitFor(() => expect(mockedGet).toHaveBeenCalledTimes(2));

    expect(mockedMany).toHaveBeenCalledTimes(1);
    expect(mockedMany).toHaveBeenCalledWith(['pk-npub1lawyer7']);
  });

  it('carries the real ISO start time through, for the agenda date block and countdown', async () => {
    const { result } = renderHook(() => useMyConsultations());
    await waitFor(() => expect(result.current.consultations).toHaveLength(1));

    expect(result.current.consultations[0].startTime).toBe(upcoming.start_time);
  });

  it('maps the hand-paid refund fields', async () => {
    const refund = {
      id: 9, status: 'pending', amount_sats: 50_000, original_rail: 'onchain',
      refund_destination: 'xbt1qdest', settled_at: null, relayed: true,
    };
    const withoutRelayed: Partial<typeof refund> = { ...refund };
    delete withoutRelayed.relayed;
    mockedGet.mockImplementation((url: string) => {
      if (url === '/db_api/my_client_bookings/summary') {
        return Promise.resolve({ data: { completed: 0, completed_minutes: 0, cancelled: 0 } });
      }
      return Promise.resolve({
        data: url.endsWith('my_client_bookings')
          ? [
              { ...upcoming, pending_refund: refund },
              { ...upcoming, id: 2, pending_refund: withoutRelayed },
            ]
          : [],
      });
    });

    const { result } = renderHook(() => useMyConsultations());
    await waitFor(() => expect(result.current.consultations).toHaveLength(2));

    const byId = new Map(result.current.consultations.map((c) => [c.slotId, c]));
    expect(byId.get(1)?.pendingRefund).toEqual({
      id: 9, status: 'pending', amountSats: 50_000, originalRail: 'onchain',
      refundDestination: 'xbt1qdest', settledAt: null, relayed: true,
      markedPaidAt: null, refundTxid: null, receivedSats: null, confirmations: 0, confirmationsRequired: null,
    });
    expect(byId.get(2)?.pendingRefund?.relayed).toBe(false);
  });

  it('maps the chain-watch fields of a confirming refund', async () => {
    const refund = {
      id: 9, status: 'confirming', amount_sats: 50_000, original_rail: 'onchain',
      refund_destination: 'xbt1qdest', settled_at: null, relayed: true,
      marked_paid_at: '2026-11-12T10:00:00Z', refund_txid: 'abc123', refund_received_sats: 49_000,
      refund_confirmations: 1, refund_confirmations_required: 3,
    };
    mockedGet.mockImplementation((url: string) => {
      if (url === '/db_api/my_client_bookings/summary') {
        return Promise.resolve({ data: { completed: 0, completed_minutes: 0, cancelled: 0 } });
      }
      return Promise.resolve({ data: url.endsWith('my_client_bookings') ? [{ ...upcoming, pending_refund: refund }] : [] });
    });

    const { result } = renderHook(() => useMyConsultations());
    await waitFor(() => expect(result.current.consultations).toHaveLength(1));

    expect(result.current.consultations[0].pendingRefund).toMatchObject({
      markedPaidAt: '2026-11-12T10:00:00Z', refundTxid: 'abc123', receivedSats: 49_000,
      confirmations: 1, confirmationsRequired: 3,
    });
  });
});
