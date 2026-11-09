import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

import JoinByLink from '../../components/Guest/JoinByLink';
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

function mount() {
  return render(
    <MemoryRouter initialEntries={[`/join/${TOKEN}`]}>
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
    mockedApi.get.mockResolvedValue({ data: { challenge: 'abc' } });
  });

  it('removes the token from the address bar as soon as the page opens', () => {
    const spy = jest.spyOn(window.history, 'replaceState');
    mount();
    expect(spy.mock.calls.some((c) => c[2] === '/join')).toBe(true);
    spy.mockRestore();
  });

  it('tells the guest the lawyer must let them in and when the link stops working', () => {
    mount();
    expect(screen.getByText(/lawyer will let you in/i)).toBeInTheDocument();
    expect(screen.getByText(/10 minutes after you leave/i)).toBeInTheDocument();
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

  it('says plainly when the link was already used', async () => {
    mockedApi.post.mockRejectedValue({
      response: { status: 410, data: { error: 'This link was already used by someone else.', code: 'GUEST_LINK_USED' } },
    });
    mount();
    await userEvent.click(screen.getByRole('button', { name: /join/i }));

    expect(await screen.findByText('This link was already used by someone else.')).toBeInTheDocument();
  });
});
