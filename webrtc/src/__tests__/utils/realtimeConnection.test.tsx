import { act, renderHook } from '@testing-library/react';
import type { EventStreamOptions } from '../../components/Utils/realtime/eventStream';

const instances: Array<{ opts: EventStreamOptions; start: jest.Mock; stop: jest.Mock }> = [];
jest.mock('../../components/Utils/realtime/eventStream', () => ({
  EventStream: jest.fn().mockImplementation((opts: EventStreamOptions) => {
    const instance = { opts, start: jest.fn(), stop: jest.fn() };
    instances.push(instance);
    return instance;
  }),
}));
jest.mock('../../components/Utils/apiClient', () => ({ refreshAccessToken: jest.fn() }));

import { useRealtimeConnection } from '../../components/Utils/realtime/useRealtimeConnection';
import { useTokenState } from '../../components/States/AuthStates';
import { useRealtimeStore, COALESCE_MS } from '../../components/States/RealtimeStore';

describe('useRealtimeConnection', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    instances.length = 0;
    useRealtimeStore.getState().reset();
    act(() => useTokenState.getState().clearAccessToken());
  });
  afterEach(() => jest.useRealTimers());

  it('opens the feed once signed in and closes it on sign-out', () => {
    renderHook(() => useRealtimeConnection());
    expect(instances).toHaveLength(0);

    act(() => useTokenState.setState({ accessToken: 'tok', npub: 'npub1me' }));
    expect(instances).toHaveLength(1);
    expect(instances[0].start).toHaveBeenCalled();
    expect(instances[0].opts.url).toMatch(/\/api\/events$/);

    act(() => useTokenState.getState().clearAccessToken());
    expect(instances[0].stop).toHaveBeenCalled();
  });

  it('keeps the same feed when only the token is refreshed', () => {
    renderHook(() => useRealtimeConnection());
    act(() => useTokenState.setState({ accessToken: 'tok', npub: 'npub1me' }));
    act(() => useTokenState.setState({ accessToken: 'tok2', npub: 'npub1me' }));
    expect(instances).toHaveLength(1);
    expect(instances[0].stop).not.toHaveBeenCalled();
  });

  it('routes booking, activity and resync events into the store', () => {
    renderHook(() => useRealtimeConnection());
    act(() => useTokenState.setState({ accessToken: 'tok', npub: 'npub1me' }));
    const { onEvent, onOpen } = instances[0].opts;

    act(() => { onEvent('booking.updated', { booking_id: 3 }); jest.advanceTimersByTime(COALESCE_MS); });
    expect(useRealtimeStore.getState().bookingRevision).toBe(1);
    expect(useRealtimeStore.getState().changedBookingIds).toEqual(new Set([3]));

    act(() => { onEvent('activity.updated', {}); jest.advanceTimersByTime(COALESCE_MS); });
    expect(useRealtimeStore.getState().activityRevision).toBe(1);

    act(() => onOpen(false));
    expect(useRealtimeStore.getState().bookingRevision).toBe(1);

    act(() => onOpen(true));
    expect(useRealtimeStore.getState().bookingRevision).toBe(2);
    expect(useRealtimeStore.getState().activityRevision).toBe(2);

    act(() => onEvent('resync', {}));
    expect(useRealtimeStore.getState().bookingRevision).toBe(3);
  });
});
