import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

import JoinByLink from '../../components/Guest/JoinByLink';
import { GUEST_LINK_KEY, GUEST_NAME_KEY, GUEST_SESSION_KEY, guestKeyFor } from '../../components/Guest/guestSession';
import api from '../../components/Utils/apiClient';
import { useTokenState } from '../../components/States/AuthStates';
import { getNamespacedAccountInfo } from '../../components/Utils/AuthContext';
import { nip19 } from 'nostr-tools';

jest.mock('../../components/Utils/apiClient', () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn() },
  extractApiError: jest.fn((err: { response?: { data?: { error?: string } } }) => err?.response?.data?.error ?? 'error'),
  extractApiErrorCode: jest.fn((err: { response?: { data?: { code?: string } } }) => err?.response?.data?.code ?? null),
}));

const mockedApi = api as unknown as { get: jest.Mock; post: jest.Mock };
const TOKEN = 'k3Vq9xY2aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456_-';

function mount(entry: string | { pathname: string; state?: unknown } = `/join/${TOKEN}`) {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <Routes>
        <Route path="/join/:token" element={<JoinByLink />} />
        <Route path="/join" element={<JoinByLink />} />
        <Route path="/session/:room" element={<div>In room</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('JoinByLink', () => {
  beforeEach(() => {
    mockedApi.get.mockReset();
    mockedApi.post.mockReset();
    localStorage.clear();
    sessionStorage.clear();
    useTokenState.getState().clearAccessToken();
    mockedApi.get.mockResolvedValue({ data: { challenge: 'abc' } });
  });

  it('removes the token from the address bar as soon as the page opens', () => {
    const spy = jest.spyOn(window.history, 'replaceState');
    mount();
    expect(spy.mock.calls.some((c) => c[2] === '/join')).toBe(true);
    spy.mockRestore();
  });

  it('tells the guest the lawyer must let them in, and that the link is shared', () => {
    mount();
    expect(screen.getByText(/lawyer will let you in/i)).toBeInTheDocument();
    expect(screen.getByText(/anyone with this link can knock/i)).toBeInTheDocument();
    expect(screen.queryByText(/works for one person/i)).not.toBeInTheDocument();
    expect(screen.getByText(/within 15 minutes/i)).toBeInTheDocument();
  });

  it('remembers the link for this tab so a reload can come back', () => {
    mount();
    expect(sessionStorage.getItem(GUEST_LINK_KEY)).toBe(TOKEN);
  });

  it('resumes a guest on reload without asking for the link again', async () => {
    sessionStorage.setItem(GUEST_LINK_KEY, TOKEN);
    sessionStorage.setItem(GUEST_SESSION_KEY, '42');
    sessionStorage.setItem(GUEST_NAME_KEY, 'Ana');
    mockedApi.post.mockResolvedValue({ data: { token: 'jwt', room_id: 42, npub: 'npub1x', display_name: 'Ana' } });
    mount('/join');

    expect(await screen.findByText('In room')).toBeInTheDocument();
    expect(mockedApi.post.mock.calls[0][1].token).toBe(TOKEN);
    expect(useTokenState.getState().accessToken).toBe('jwt');
  });

  it("retries with a fresh key when the old guest's visit lapsed but the link is open", async () => {
    mockedApi.post
      .mockRejectedValueOnce({ response: { status: 410, data: { error: 'closed', code: 'GUEST_LINK_CLOSED' } } })
      .mockResolvedValueOnce({ data: { token: 'jwt', room_id: 42, npub: 'npub1y', display_name: 'Ana' } });
    const oldKey = guestKeyFor(TOKEN);
    mount();
    await userEvent.click(screen.getByRole('button', { name: /join/i }));

    expect(await screen.findByText('In room')).toBeInTheDocument();
    expect(mockedApi.post).toHaveBeenCalledTimes(2);
    expect(mockedApi.post.mock.calls[1][1].login.npub).not.toBe(mockedApi.post.mock.calls[0][1].login.npub);
    expect(guestKeyFor(TOKEN)).not.toBe(oldKey);
  });

  it('does not retry forever when the link itself is closed', async () => {
    mockedApi.post.mockRejectedValue({ response: { status: 410, data: { error: 'This link no longer works.', code: 'GUEST_LINK_CLOSED' } } });
    mount();
    await userEvent.click(screen.getByRole('button', { name: /join/i }));

    expect(await screen.findByText('This link no longer works.')).toBeInTheDocument();
    expect(mockedApi.post).toHaveBeenCalledTimes(2);
  });

  it('says the guest left the meeting after pressing Leave', () => {
    mount({ pathname: '/join', state: { left: true } });
    expect(screen.getByText(/you left the meeting/i)).toBeInTheDocument();
  });

  it('joins with a throwaway key and goes to the room', async () => {
    mockedApi.post.mockResolvedValue({ data: { token: 'jwt', room_id: 42, npub: 'npub1x', display_name: 'Ana' } });
    mount();

    await userEvent.type(screen.getByLabelText(/your name/i), 'Ana');
    await userEvent.click(screen.getByRole('button', { name: /join/i }));

    expect(await screen.findByText('In room')).toBeInTheDocument();
    const [url, body] = mockedApi.post.mock.calls[0];
    expect(url).toBe('/api/guest/redeem');
    expect(body.token).toBe(TOKEN);
    expect(body.display_name).toBe('Ana');
    expect(body.login.npub).toMatch(/^npub1/);
    expect(JSON.stringify(body)).not.toMatch(/nsec1/);
    expect(useTokenState.getState().accessToken).toBe('jwt');
  });

  it('reuses the same throwaway key to rejoin from this browser', async () => {
    mockedApi.post.mockResolvedValue({ data: { token: 'jwt', room_id: 42, npub: 'npub1x', display_name: 'Ana' } });
    mount();
    await userEvent.click(screen.getByRole('button', { name: /join/i }));
    await screen.findByText('In room');
    const first = mockedApi.post.mock.calls[0][1].login.npub;

    mount();
    await userEvent.click(screen.getAllByRole('button', { name: /join/i }).at(-1)!);
    expect(mockedApi.post.mock.calls[1][1].login.npub).toBe(first);
  });

  it('makes the throwaway key the session signer, so room chat can sign', async () => {
    mockedApi.post.mockResolvedValue({ data: { token: 'jwt', room_id: 42, npub: 'npub1x', display_name: 'Ana' } });
    mount();
    await userEvent.click(screen.getByRole('button', { name: /join/i }));
    await screen.findByText('In room');

    const sent = mockedApi.post.mock.calls[0][1].login.npub as string;
    const info = getNamespacedAccountInfo('client') as { nsec?: string; pubkey?: string; signerType?: string };
    expect(info.signerType).toBe('nsec');
    expect(info.nsec).toMatch(/^nsec1/);
    expect(nip19.npubEncode(info.pubkey as string)).toBe(sent);
  });

  it('says plainly when the link has expired', async () => {
    mockedApi.post.mockRejectedValue({
      response: { status: 410, data: { error: 'This link has expired. Ask the lawyer for a new one.', code: 'GUEST_LINK_EXPIRED' } },
    });
    mount();
    await userEvent.click(screen.getByRole('button', { name: /join/i }));

    expect(await screen.findByText('This link has expired. Ask the lawyer for a new one.')).toBeInTheDocument();
  });
});
