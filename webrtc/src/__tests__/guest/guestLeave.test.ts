import { renderHook } from '@testing-library/react';

import { useEndCall } from '../../components/Utils/RoomUtils';
import { endGuestVisit } from '../../components/Guest/guestSession';

jest.mock('../../components/Utils/apiClient', () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn() },
}));
jest.mock('../../components/Guest/guestSession', () => ({
  ...jest.requireActual('../../components/Guest/guestSession'),
  endGuestVisit: jest.fn().mockResolvedValue(undefined),
}));

const mockedEnd = endGuestVisit as jest.Mock;

function leave() {
  const navigate = jest.fn();
  const leaveRoomFn = jest.fn((_room: string, cb: () => void) => cb());
  const { result } = renderHook(() => useEndCall());
  result.current.handleLeaveCall('42', null, navigate, jest.fn(), leaveRoomFn);
  return { navigate, leaveRoomFn };
}

describe('a guest leaving the call', () => {
  beforeEach(() => {
    mockedEnd.mockClear();
    sessionStorage.clear();
  });

  it('ends the visit and goes to /join, not /home', async () => {
    sessionStorage.setItem('moreinlaw.guestSession', '42');
    const { navigate, leaveRoomFn } = leave();

    expect(leaveRoomFn).toHaveBeenCalled();
    expect(mockedEnd).toHaveBeenCalled();
    await Promise.resolve();
    await Promise.resolve();
    expect(navigate).toHaveBeenCalledWith('/join', { replace: true, state: { left: true } });
    expect(navigate).not.toHaveBeenCalledWith('/home', expect.anything());
  });

  it('leaves a signed-in client alone: home, and no guest sign-out', () => {
    const { navigate } = leave();

    expect(mockedEnd).not.toHaveBeenCalled();
    expect(navigate).toHaveBeenCalledWith('/home', { replace: true });
  });
});
