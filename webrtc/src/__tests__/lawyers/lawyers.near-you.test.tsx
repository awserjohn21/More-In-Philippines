import { render, screen, waitFor, act, within, configure } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';

// The heaviest UI suite: all 17 fixture lawyers render and several tests drive MUI dropdowns.
// It passes alone and in most full runs, but timed out once when every core was busy -- and CI
// shares its PC with the backend build and the integration legs. These limits only give slow
// runs room to finish; a test that is actually broken still fails, just later. Jest runs each
// test file in its own module registry, so neither setting leaks into other suites.
jest.setTimeout(30_000); // per test (default 5 s)
configure({ asyncUtilTimeout: 5_000 }); // each waitFor/findBy* (default 1 s)

import LawyersPage from '../../components/Client/Lawyers/lawyers';
import api from '../../components/Utils/apiClient';
import {
  METRO_MANILA_LAWYERS,
  CLIENT_MANILA,
  NEAREST_THREE_MUNICIPALITIES,
} from '../../test/fixtures/metroManila';

// Not what these tests are about: hand back the seeded vocabulary instead of letting the hook
// hit an API mock that (deliberately) rejects any URL it was not told about.
jest.mock('../../components/Utils/practiceAreas', () => ({
  ...jest.requireActual('../../components/Utils/practiceAreas'),
  usePracticeAreas: () => ({
    areas: jest.requireActual('../../test/practiceAreasFixture').PRACTICE_AREAS_FIXTURE,
    loading: false,
    error: false,
  }),
}));

const mockedApi = api as unknown as { get: jest.Mock; post: jest.Mock };

// ── Module mocks ──────────────────────────────────────────────────────────────
// ngeohash is NOT mocked here — real library for accurate distance math.

jest.mock('react-router-dom', () => ({
  ...jest.requireActual('react-router-dom'),
  useNavigate: () => jest.fn(),
}));

// SimplePool captures onevent/oneose so tests can drive the Nostr profile feed.
// nip19.decode transforms 'npub1<city>' → { type: 'npub', data: 'pk_<city>' }
// matching the pubkey field on each fixture lawyer.
type NostrHandlers = {
  onevent: (ev: { pubkey: string; content: string; kind: number; id: string; created_at: number; tags: string[][]; sig: string }) => void;
  oneose: () => void;
};

let capturedHandlers: NostrHandlers | null = null;

jest.mock('nostr-tools', () => ({
  SimplePool: jest.fn().mockImplementation(() => ({
    subscribeMany: jest.fn().mockImplementation(
      (_relays: unknown, _filter: unknown, handlers: NostrHandlers) => {
        capturedHandlers = handlers;
        return { close: jest.fn() };
      }
    ),
    close: jest.fn(),
  })),
  nip19: {
    decode: jest.fn().mockImplementation((npub: string) => ({
      type: 'npub',
      data: npub.replace('npub1', 'pk_'),
    })),
  },
}));

jest.mock('../../components/Utils/apiClient', () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn() },
}));

// ── Geolocation helpers ───────────────────────────────────────────────────────

type GeoSuccessCb = (position: GeolocationPosition) => void;
type GeoErrorCb = (error: GeolocationPositionError) => void;

let capturedGeoSuccess: GeoSuccessCb | null = null;
let capturedGeoError: GeoErrorCb | null = null;
const mockClearWatch = jest.fn();

function makePosition(lat: number, lon: number, accuracy = 25): GeolocationPosition {
  return {
    coords: {
      latitude: lat, longitude: lon, accuracy,
      altitude: null, altitudeAccuracy: null, heading: null, speed: null,
      toJSON: () => ({}),
    },
    timestamp: Date.now(),
    toJSON: () => ({}),
  } as unknown as GeolocationPosition;
}

function makeError(code: number): GeolocationPositionError {
  return { code, message: 'test', PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 } as unknown as GeolocationPositionError;
}

// ── Shared helpers ────────────────────────────────────────────────────────────

function renderPage() {
  return render(
    <MemoryRouter>
      <LawyersPage />
    </MemoryRouter>
  );
}

// Fire kind-0 Nostr events for every Metro Manila lawyer, then signal oneose.
async function fireAllLawyerProfiles() {
  for (const l of METRO_MANILA_LAWYERS) {
    act(() => {
      capturedHandlers!.onevent({
        pubkey: l.pubkey,
        content: JSON.stringify({
          displayName: l.name,
          geohash: l.geohash,
          label: { country: 'Philippines', region: 'NCR', municipality: l.municipality },
          address: `${l.municipality}, Metro Manila, Philippines`,
        }),
        kind: 0,
        id: `id_${l.id}`,
        created_at: 0,
        tags: [],
        sig: '',
      });
    });
  }
  // Flush promise chain: oneose → fetchNostrProfiles resolves → setIsLoading(false)
  await act(async () => { capturedHandlers!.oneose(); });
}

// ── Setup ─────────────────────────────────────────────────────────────────────

beforeEach(() => {
  capturedHandlers = null;
  capturedGeoSuccess = null;
  capturedGeoError = null;
  mockClearWatch.mockReset();

  // Set here (not in jest.mock factory) because METRO_MANILA_LAWYERS isn't
  // available when Jest hoists mock factories above imports.
  mockedApi.get.mockResolvedValue({
    status: 200,
    data: METRO_MANILA_LAWYERS.map(l => ({ id: Number(l.id), npub: l.npub })),
  });

  Object.defineProperty(global.navigator, 'geolocation', {
    configurable: true,
    value: {
      watchPosition: jest.fn((s: GeoSuccessCb, e: GeoErrorCb) => {
        capturedGeoSuccess = s;
        capturedGeoError = e;
        return 1;
      }),
      clearWatch: mockClearWatch,
    },
  });
});

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('LawyersPage — Near You section', () => {
  it('1 — renders exactly 3 nearest lawyer cards when geolocation is granted', async () => {
    renderPage();

    await waitFor(() => expect(capturedHandlers).not.toBeNull());
    await fireAllLawyerProfiles();
    act(() => { capturedGeoSuccess!(makePosition(CLIENT_MANILA.lat, CLIENT_MANILA.lon)); });

    await waitFor(() => {
      expect(screen.getByText("We've found lawyers around your area")).toBeInTheDocument();
    });

    // Scope to the Near You Box via its unique caption text.
    // MUI Stack (MuiStack-root) sits inside the section Box (MuiBox-root);
    // closest('.MuiBox-root') from the caption stops at that section Box,
    // keeping the full-directory cards out of scope.
    const nearYouCaption = screen.getByText('Near You');
    const nearYouBox = nearYouCaption.closest('.MuiBox-root') as HTMLElement;
    const bookButtons = within(nearYouBox).getAllByRole('button', { name: /book appointment/i });
    expect(bookButtons).toHaveLength(3);
  });

  it('2 — the 3 nearest lawyers are City of Manila, San Juan, Caloocan (sorted closest-first)', async () => {
    renderPage();

    await waitFor(() => expect(capturedHandlers).not.toBeNull());
    await fireAllLawyerProfiles();
    act(() => { capturedGeoSuccess!(makePosition(CLIENT_MANILA.lat, CLIENT_MANILA.lon)); });

    await waitFor(() => {
      expect(screen.getByText("We've found lawyers around your area")).toBeInTheDocument();
    });

    // Each fixture lawyer has a unique name; check all 3 appear in the Near You section.
    const expectedNames = NEAREST_THREE_MUNICIPALITIES.map(
      m => METRO_MANILA_LAWYERS.find(l => l.municipality === m)!.name
    );
    for (const name of expectedNames) {
      expect(screen.getAllByText(name).length).toBeGreaterThan(0);
    }
  });

  it('3 — distance chips are present and sorted non-decreasing', async () => {
    renderPage();

    await waitFor(() => expect(capturedHandlers).not.toBeNull());
    await fireAllLawyerProfiles();
    act(() => { capturedGeoSuccess!(makePosition(CLIENT_MANILA.lat, CLIENT_MANILA.lon)); });

    await waitFor(() => {
      expect(screen.getByText("We've found lawyers around your area")).toBeInTheDocument();
    });

    // Scope chip query to the Near You section only — the full directory also
    // renders distance chips for all 17 lawyers, which would break the ordering check.
    const nearYouBox = screen.getByText('Near You').closest('.MuiBox-root') as HTMLElement;
    const chips = within(nearYouBox).getAllByText(/[\d.]+ km away/);
    const values = chips.map(el => parseFloat(el.textContent!));
    expect(values.length).toBeGreaterThan(0);
    for (let i = 1; i < values.length; i++) {
      expect(values[i]).toBeGreaterThanOrEqual(values[i - 1]);
    }
  });

  it('4 — "Near You" does NOT appear when geolocation is denied', async () => {
    renderPage();

    await waitFor(() => expect(capturedHandlers).not.toBeNull());
    await fireAllLawyerProfiles();
    act(() => { capturedGeoError!(makeError(1)); }); // PERMISSION_DENIED

    await waitFor(() => {
      expect(screen.queryByText("We've found lawyers around your area")).not.toBeInTheDocument();
      expect(screen.getByText(/Location access denied/)).toBeInTheDocument();
    });
  });

  it('5 — all 17 Metro Manila lawyers appear in the full directory', async () => {
    renderPage();

    await waitFor(() => expect(capturedHandlers).not.toBeNull());
    await fireAllLawyerProfiles();
    act(() => { capturedGeoSuccess!(makePosition(CLIENT_MANILA.lat, CLIENT_MANILA.lon)); });

    await waitFor(() => {
      // All 17 names must be in the document (Near You shows 3, directory shows all 17).
      for (const l of METRO_MANILA_LAWYERS) {
        expect(screen.getAllByText(l.name).length).toBeGreaterThan(0);
      }
    });
  });

  it('6 — location filter Country → Region → City narrows to a single lawyer', async () => {
    const user = userEvent.setup();
    renderPage();

    await waitFor(() => expect(capturedHandlers).not.toBeNull());
    await fireAllLawyerProfiles();
    act(() => { capturedGeoSuccess!(makePosition(CLIENT_MANILA.lat, CLIENT_MANILA.lon)); });

    // Wait for directory to load
    await waitFor(() => expect(screen.getAllByText(/Book Appointment/i).length).toBeGreaterThan(0));

    // Select Philippines
    const countryInput = screen.getByLabelText(/country/i);
    await user.click(countryInput);
    await user.type(countryInput, 'Phil');
    const phOption = await screen.findByText('Philippines');
    await user.click(phOption);

    // Select NCR
    const regionInput = screen.getByLabelText(/region/i);
    await user.click(regionInput);
    await user.type(regionInput, 'NCR');
    const ncrOption = await screen.findByText('NCR');
    await user.click(ncrOption);

    // Select Makati
    const cityInput = screen.getByLabelText(/city/i);
    await user.click(cityInput);
    await user.type(cityInput, 'Makati');
    const makatiOption = await screen.findByText('Makati');
    await user.click(makatiOption);

    await waitFor(() => {
      // Only Atty. Cruz should remain in the directory
      const bookButtons = screen.getAllByRole('button', { name: /book appointment/i });
      // Near You may still show up to 3; the directory filtered section shows 1
      expect(screen.getByText(/1 lawyer in Makati/i)).toBeInTheDocument();
      expect(bookButtons.length).toBeGreaterThanOrEqual(1);
    });

    expect(screen.getByText('Atty. Cruz')).toBeInTheDocument();
    // Three sequential dropdown interactions over the full 17-lawyer directory.
    // It runs in ~3s alone but crosses jest's 5s default under parallel load,
    // which made it look flaky. The work is genuinely this slow, so give it room
    // rather than thinning out what it exercises.
  }, 20000);

  describe('specialty filter cancellation (P13 regression)', () => {
    // Distinct from METRO_MANILA_LAWYERS on purpose: this suite never completes Nostr
    // enrichment for the specialty/clear fetches (irrelevant to what's under test — the
    // *base* roster fetch race, resolved before enrichment even starts), so lawyers render
    // under their raw npub shorthand, not "Atty. X". Only length matters here (>12 chars
    // truncates per lawyers.tsx's own name-shortening rule), so these are deliberately short.
    const LITIGATION_ONLY = [
      { id: 101, npub: 'npub1a' },
      { id: 102, npub: 'npub1b' },
    ];
    const FULL_LIST = [
      { id: 101, npub: 'npub1a' },
      { id: 102, npub: 'npub1b' },
      { id: 103, npub: 'npub1c' },
      { id: 104, npub: 'npub1d' },
    ];

    it('does not let a stale specialization response overwrite a newer unfiltered one that resolved first', async () => {
      const user = userEvent.setup();
      let resolveLitigation: ((v: unknown) => void) | null = null;
      let resolveUnfilteredAfterClear: ((v: unknown) => void) | null = null;
      let unfilteredCallCount = 0;

      mockedApi.get.mockImplementation((url: string, config?: { params?: { specialization?: string } }) => {
        if (url !== '/db_api/lawyers') return Promise.reject(new Error(`unexpected url: ${url}`));
        if (config?.params?.specialization === 'Litigation') {
          return new Promise((resolve) => { resolveLitigation = resolve; });
        }
        unfilteredCallCount += 1;
        if (unfilteredCallCount === 1) {
          // Initial mount fetch — resolves immediately so the page settles before the
          // filter interactions below.
          return Promise.resolve({ status: 200, data: FULL_LIST });
        }
        return new Promise((resolve) => { resolveUnfilteredAfterClear = resolve; });
      });

      renderPage();

      // Let the initial unfiltered mount fetch settle, including its Nostr enrichment, so
      // isLoading is false before interacting with the (disabled-while-loading) Autocomplete.
      await waitFor(() => expect(capturedHandlers).not.toBeNull());
      await act(async () => { capturedHandlers!.oneose(); });
      await waitFor(() => {
        expect(screen.getAllByRole('button', { name: /book appointment/i }).length).toBe(FULL_LIST.length);
      });

      // Select "Litigation" — fetch A starts, held pending.
      const practiceAreaInput = screen.getByLabelText(/practice area/i);
      await user.click(practiceAreaInput);
      await user.type(practiceAreaInput, 'Litigation');
      const litigationOption = await screen.findByRole('option', { name: 'Litigation' });
      await user.click(litigationOption);
      await waitFor(() => expect(resolveLitigation).not.toBeNull());

      // Click the always-enabled "Clear specialty filter" icon — fetch B (unfiltered)
      // starts, also held pending. Not gated by isLoading, unlike the Autocomplete itself.
      const handlersBeforeClear = capturedHandlers;
      const clearButton = screen.getByTitle('Clear specialty filter');
      await user.click(clearButton);
      await waitFor(() => expect(resolveUnfilteredAfterClear).not.toBeNull());

      // Resolve the current, correct unfiltered fetch FIRST, then settle its own Nostr
      // enrichment (a fresh subscribeMany call reassigns the shared capturedHandlers) so
      // isLoading clears and the roster renders the full list.
      await act(async () => { resolveUnfilteredAfterClear!({ status: 200, data: FULL_LIST }); });
      await waitFor(() => expect(capturedHandlers).not.toBe(handlersBeforeClear));
      await act(async () => { capturedHandlers!.oneose(); });
      await waitFor(() => {
        expect(screen.getAllByRole('button', { name: /book appointment/i }).length).toBe(FULL_LIST.length);
      });

      // NOW resolve the STALE Litigation response, arriving *after* the newer, already-
      // rendered unfiltered result -- the exact ordering inversion the finding describes.
      // Without the cancellation guard, this silently overwrites the correct roster.
      await act(async () => { resolveLitigation!({ status: 200, data: LITIGATION_ONLY }); });

      await waitFor(() => {
        expect(screen.getAllByRole('button', { name: /book appointment/i }).length).toBe(FULL_LIST.length);
      });
    });

    it('does not re-fetch when clearing filters with the specialization filter already empty', async () => {
      const user = userEvent.setup();
      // Uses METRO_MANILA_LAWYERS (not the bare LITIGATION_ONLY/FULL_LIST fixtures above)
      // because the Country dropdown's options are derived from each lawyer's Nostr-enriched
      // `label.country` field, not the base roster response — reachable here only through
      // fireAllLawyerProfiles's real "Philippines" label.
      let lawyersCallCount = 0;
      mockedApi.get.mockImplementation((url: string) => {
        if (url !== '/db_api/lawyers') return Promise.reject(new Error(`unexpected url: ${url}`));
        lawyersCallCount += 1;
        return Promise.resolve({
          status: 200,
          data: METRO_MANILA_LAWYERS.map(l => ({ id: Number(l.id), npub: l.npub })),
        });
      });

      renderPage();
      await waitFor(() => expect(capturedHandlers).not.toBeNull());
      await fireAllLawyerProfiles();
      await waitFor(() => expect(lawyersCallCount).toBe(1));

      // Set a location filter only — specialization stays empty throughout.
      const countryInput = screen.getByLabelText(/country/i);
      await user.click(countryInput);
      await user.type(countryInput, 'Phil');
      const phOption = await screen.findByText('Philippines');
      await user.click(phOption);

      const callsAfterLocationFilter = lawyersCallCount;
      // "Clear filters" is reachable here (hasFilter is true from the location filter
      // alone) and unconditionally called setSelectedSpecializations([]) — a fresh array on
      // an already-empty filter, re-triggering the roster fetch for no reason.
      await user.click(screen.getByTitle('Clear filters'));

      // Give any spurious effect a chance to fire, then confirm it didn't.
      await new Promise((r) => setTimeout(r, 0));
      expect(lawyersCallCount).toBe(callsAfterLocationFilter);
    });
  });
});
