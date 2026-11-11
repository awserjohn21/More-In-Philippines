import { act, renderHook } from '@testing-library/react';
import { useRealtimeStore, COALESCE_MS } from '../../components/States/RealtimeStore';
import { useActivityRevision, useBookingRevision } from '../../components/Utils/realtime/useLiveRevision';

describe('RealtimeStore', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    useRealtimeStore.getState().reset();
  });
  afterEach(() => jest.useRealTimers());

  it('coalesces booking changes within 150 ms', () => {
    const { bookingChanged } = useRealtimeStore.getState();
    bookingChanged(1);
    bookingChanged(2);
    expect(useRealtimeStore.getState().bookingRevision).toBe(0);

    jest.advanceTimersByTime(COALESCE_MS);
    const state = useRealtimeStore.getState();
    expect(state.bookingRevision).toBe(1);
    expect(state.changedBookingIds).toEqual(new Set([1, 2]));
  });

  it('coalesces activity changes within 150 ms', () => {
    const { activityChanged } = useRealtimeStore.getState();
    activityChanged();
    activityChanged();
    activityChanged();
    jest.advanceTimersByTime(COALESCE_MS);
    expect(useRealtimeStore.getState().activityRevision).toBe(1);
  });

  it('resyncAll bumps both revisions at once', () => {
    useRealtimeStore.getState().resyncAll();
    const state = useRealtimeStore.getState();
    expect(state.bookingRevision).toBe(1);
    expect(state.activityRevision).toBe(1);
    expect(state.changedBookingIds).toBe('all');
  });
});

describe('live revision hooks', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    useRealtimeStore.getState().reset();
  });
  afterEach(() => jest.useRealTimers());

  const change = (fn: () => void) => act(() => { fn(); jest.advanceTimersByTime(COALESCE_MS); });

  it('booking revision changes for any batch without an id', () => {
    const { result } = renderHook(() => useBookingRevision());
    expect(result.current).toBe(0);
    change(() => useRealtimeStore.getState().bookingChanged(9));
    expect(result.current).toBe(1);
  });

  it('ignores batches without its id', () => {
    const { result } = renderHook(() => useBookingRevision(5));
    change(() => useRealtimeStore.getState().bookingChanged(9));
    expect(result.current).toBe(0);
    change(() => useRealtimeStore.getState().bookingChanged(5));
    expect(result.current).toBe(1);
  });

  it('changes on resync', () => {
    const { result } = renderHook(() => useBookingRevision(5));
    act(() => useRealtimeStore.getState().resyncAll());
    expect(result.current).toBe(1);
  });

  it('activity revision changes on activity events only', () => {
    const { result } = renderHook(() => useActivityRevision());
    change(() => useRealtimeStore.getState().bookingChanged(1));
    expect(result.current).toBe(0);
    change(() => useRealtimeStore.getState().activityChanged());
    expect(result.current).toBe(1);
  });
});
