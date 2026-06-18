// import React from 'react';
import { render, screen, waitFor, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

import LawyersPage from '../../components/Client/Lawyers/lawyers';

// ── Module mocks ──────────────────────────────────────────────────────────────

jest.mock('react-router-dom', () => ({
  ...jest.requireActual('react-router-dom'),
  useNavigate: () => jest.fn(),
}));

// encode returns a stable stub; decode returns fixed coords for distance calc
jest.mock('ngeohash', () => ({
  encode: jest.fn().mockReturnValue('gh8'),
  decode: jest.fn().mockReturnValue({ latitude: 14.5995, longitude: 120.9842 }),
}));

jest.mock('nostr-tools', () => ({
  SimplePool: jest.fn().mockImplementation(() => ({
    subscribeMany: jest.fn().mockReturnValue({ close: jest.fn() }),
    close: jest.fn(),
  })),
  nip19: {
    decode: jest.fn().mockReturnValue({ type: 'npub', data: 'pubkey' }),
  },
}));

// /lawyers returns an empty list so Nostr profile fetching is skipped
jest.mock('../../components/Utils/apiClient', () => ({
  __esModule: true,
  default: {
    get: jest.fn().mockResolvedValue({ status: 200, data: [] }),
    post: jest.fn(),
  },
}));

// ── Geolocation helpers ───────────────────────────────────────────────────────

type GeoSuccessCb = (position: GeolocationPosition) => void;
type GeoErrorCb = (error: GeolocationPositionError) => void;

let capturedSuccess: GeoSuccessCb | null = null;
let capturedError: GeoErrorCb | null = null;
const mockClearWatch = jest.fn();

function makePosition(accuracy: number): GeolocationPosition {
  return {
    coords: {
      latitude: 14.5995,
      longitude: 120.9842,
      accuracy,
      altitude: null,
      altitudeAccuracy: null,
      heading: null,
      speed: null,
      toJSON: () => ({}),
    },
    timestamp: Date.now(),
    toJSON: () => ({}),
  } as unknown as GeolocationPosition;
}


function makeError(code: number): GeolocationPositionError {
  return {
    code,
    message: 'test error',
    PERMISSION_DENIED: 1,
    POSITION_UNAVAILABLE: 2,
    TIMEOUT: 3,
  } as unknown as GeolocationPositionError;
}

function renderPage() {
  return render(
    <MemoryRouter>
      <LawyersPage />
    </MemoryRouter>
  );
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('LawyersPage — geolocation', () => {
  beforeEach(() => {
    capturedSuccess = null;
    capturedError = null;
    mockClearWatch.mockReset();

    Object.defineProperty(global.navigator, 'geolocation', {
      configurable: true,
      value: {
        watchPosition: jest.fn((s: GeoSuccessCb, e: GeoErrorCb) => {
          capturedSuccess = s;
          capturedError = e;
          return 1; // watchId returned to the component
        }),
        clearWatch: mockClearWatch,
      },
    });
  });

  it('1 — GPS warms up: coarse fix does not settle, precise fix (≤50m) does', async () => {
    renderPage();

    // Wait for watchPosition to be registered by the effect
    await waitFor(() => expect(capturedSuccess).not.toBeNull());

    act(() => { capturedSuccess!(makePosition(300)); }); // coarse — should NOT settle

    // "Detecting…" banner still present
    expect(screen.getByText(/Detecting your location/)).toBeInTheDocument();

    act(() => { capturedSuccess!(makePosition(25)); }); // GPS fix — should settle

    await waitFor(() => {
      expect(mockClearWatch).toHaveBeenCalledWith(1);
      expect(screen.queryByText(/Detecting your location/)).not.toBeInTheDocument();
    });
  });

  it('2 — outer 12 s timeout commits the best partial fix received so far', async () => {
    jest.useFakeTimers();
    try {
      renderPage();
      await waitFor(() => expect(capturedSuccess).not.toBeNull());

      act(() => { capturedSuccess!(makePosition(200)); }); // partial fix stored

      act(() => { jest.advanceTimersByTime(12000); }); // outer setTimeout fires

      await waitFor(() => {
        expect(mockClearWatch).toHaveBeenCalledWith(1);
        expect(screen.queryByText(/Detecting your location/)).not.toBeInTheDocument();
      });
    } finally {
      jest.useRealTimers();
    }
  });

  it('3 — TIMEOUT error (code 3) with a prior partial fix: uses the fix, not "unavailable"', async () => {
    renderPage();
    await waitFor(() => expect(capturedSuccess).not.toBeNull());

    act(() => { capturedSuccess!(makePosition(180)); }); // bestGeohash set
    act(() => { capturedError!(makeError(3)); });         // watchPosition TIMEOUT fires

    await waitFor(() => {
      // finish() was called — watch stopped, banner gone, no "denied" message
      expect(mockClearWatch).toHaveBeenCalledWith(1);
      expect(screen.queryByText(/Detecting your location/)).not.toBeInTheDocument();
      expect(screen.queryByText(/Location access denied/)).not.toBeInTheDocument();
    });
  });

  it('4 — TIMEOUT error (code 3) before any fix: falls through to "unavailable"', async () => {
    renderPage();
    await waitFor(() => expect(capturedError).not.toBeNull());

    act(() => { capturedError!(makeError(3)); }); // no prior success call

    await waitFor(() => {
      expect(screen.queryByText(/Detecting your location/)).not.toBeInTheDocument();
      expect(screen.queryByText(/Location access denied/)).not.toBeInTheDocument();
    });
    // finish() was NOT called (no bestGeohash), so clearWatch not called yet
    expect(mockClearWatch).not.toHaveBeenCalled();
  });

  it('5 — PERMISSION_DENIED (code 1) shows the denied warning banner', async () => {
    renderPage();
    await waitFor(() => expect(capturedError).not.toBeNull());

    act(() => { capturedError!(makeError(1)); });

    await waitFor(() => {
      expect(screen.getByText(/Location access denied/)).toBeInTheDocument();
    });
  });

  it('6 — unmount during active watch calls clearWatch (no memory / battery leak)', async () => {
    const { unmount } = renderPage();
    await waitFor(() => expect(capturedSuccess).not.toBeNull());

    unmount();

    expect(mockClearWatch).toHaveBeenCalledWith(1);

    // Firing success after unmount must not throw or trigger a React warning
    act(() => { capturedSuccess?.(makePosition(20)); });
  });

  it('7 — navigator.geolocation unavailable: "Detecting…" banner never appears', () => {
    Object.defineProperty(global.navigator, 'geolocation', {
      configurable: true,
      value: undefined,
    });

    renderPage();

    expect(screen.queryByText(/Detecting your location/)).not.toBeInTheDocument();
  });
});
