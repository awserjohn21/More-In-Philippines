import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

import BridgePage from '../../components/Auth/BridgePage';
import { completeBridgeLogin, requestFreshLogin, type BridgeRequest } from '../../components/Auth/milBridge';
import { useBridgeRequestState } from '../../components/States/BridgeRequestState';

jest.mock('../../components/Utils/apiClient', () => ({ __esModule: true, default: { post: jest.fn() } }));
jest.mock('../../components/Routes/EmbedOrgHeader', () => ({ __esModule: true, default: () => <div>org-header</div> }));
jest.mock('../../components/Auth/applyLoginSideEffects', () => ({ applyLoginSideEffects: jest.fn() }));
jest.mock('../../components/Auth/milBridge', () => ({
  ...jest.requireActual('../../components/Auth/milBridge'),
  completeBridgeLogin: jest.fn(),
  requestFreshLogin: jest.fn(() => true),
}));
jest.mock('nostr-tools', () => ({
  nip19: { npubEncode: (hex: string) => `npub1${hex}${'0'.repeat(20)}` },
}));

const PUBKEY = 'a'.repeat(64);
const event = { kind: 42069, created_at: 0, tags: [], content: '', pubkey: PUBKEY };
const okResponse = { status: 'ok', role: 'client', npub: 'npub1x', message: null };

const codedError = (code: string) => ({ response: { data: { error: 'refused', code } } });

function show(request: BridgeRequest | null, then = '/app/lawyers') {
  useBridgeRequestState.setState({ request });
  return render(
    <MemoryRouter initialEntries={[`/app/bridge?then=${encodeURIComponent(then)}`]}>
      <Routes>
        <Route path="/app/bridge" element={<BridgePage />} />
        <Route path="/login" element={<p>LOGIN PAGE</p>} />
        <Route path="/app/lawyers" element={<p>LAWYERS PAGE</p>} />
        <Route path="/home" element={<p>HOME PAGE</p>} />
      </Routes>
    </MemoryRouter>
  );
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  (completeBridgeLogin as jest.Mock).mockReset().mockResolvedValue(okResponse);
  (requestFreshLogin as jest.Mock).mockClear();
});

describe('BridgePage from a link', () => {
  const link = (): BridgeRequest => ({ payload: { npub: 'npub1x', signature: 'sig', event }, via: 'link' });

  it('signs in only on Continue, then opens the page it was given', async () => {
    show(link());
    expect(await screen.findByText('Sign in from the MoreInLaw app?')).toBeInTheDocument();
    expect(screen.getByText(/If someone sent you this link, tap Cancel/)).toBeInTheDocument();
    expect(completeBridgeLogin).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole('button', { name: /Continue/ }));
    expect(completeBridgeLogin).toHaveBeenCalledTimes(1);
    expect(await screen.findByText('LAWYERS PAGE')).toBeInTheDocument();
  });

  it('has no organization header in a browser', async () => {
    show(link());
    await screen.findByText('Sign in from the MoreInLaw app?');
    expect(screen.queryByText('org-header')).not.toBeInTheDocument();
  });

  it('never signs in when cancelled, and lands on the login page', async () => {
    show(link());
    await userEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    expect(completeBridgeLogin).not.toHaveBeenCalled();
    expect(await screen.findByText('LOGIN PAGE')).toBeInTheDocument();
  });

  it('warns when the browser already holds a different account', async () => {
    localStorage.setItem('accountInfo.client', JSON.stringify({ pubkey: 'b'.repeat(64) }));
    show(link());
    expect(await screen.findByText(/already holds a different account/)).toBeInTheDocument();
  });

  it('refuses to follow a then that leaves this site', async () => {
    show(link(), '//evil.example/steal');
    await userEvent.click(await screen.findByRole('button', { name: /Continue/ }));
    expect(await screen.findByText('HOME PAGE')).toBeInTheDocument();
  });

  it('offers only Log in after a failure, since the app cannot be reached', async () => {
    (completeBridgeLogin as jest.Mock).mockRejectedValue(codedError('SOMETHING'));
    show(link());
    await userEvent.click(await screen.findByRole('button', { name: /Continue/ }));
    expect(await screen.findByText('MoreInLaw couldn’t sign you in')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Log in' })).toBeInTheDocument();
  });
});

describe('BridgePage inside the app', () => {
  const fromApp = (appRole?: 'client' | 'lawyer') => {
    const reply = jest.fn();
    const request: BridgeRequest = {
      payload: { npub: 'npub1x', signature: 'sig', event, appRole },
      via: 'app',
      reply,
    };
    return { request, reply };
  };

  it('tells the app it is asking, then answers ok after Continue', async () => {
    const { request, reply } = fromApp('client');
    show(request);
    await screen.findByText(/The MoreInLaw app is signing you in/);
    expect(reply).toHaveBeenCalledWith('confirm');

    await userEvent.click(screen.getByRole('button', { name: /Continue/ }));
    expect(await screen.findByText('LAWYERS PAGE')).toBeInTheDocument();
    expect(reply).toHaveBeenLastCalledWith('ok');
  });

  it('opens under the organization header, as every app page does', async () => {
    show(fromApp('client').request);
    await screen.findByText(/The MoreInLaw app is signing you in/);
    expect(screen.getByText('org-header')).toBeInTheDocument();
  });

  it('answers cancelled on Cancel', async () => {
    const { request, reply } = fromApp('client');
    show(request);
    await userEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    expect(reply).toHaveBeenLastCalledWith('cancelled');
    expect(completeBridgeLogin).not.toHaveBeenCalled();
  });

  it('does not ask again for an account this browser already holds', async () => {
    localStorage.setItem('accountInfo.client', JSON.stringify({ pubkey: PUBKEY }));
    const { request } = fromApp('client');
    show(request);
    expect(await screen.findByText('LAWYERS PAGE')).toBeInTheDocument();
    expect(completeBridgeLogin).toHaveBeenCalledTimes(1);
  });

  it('asks the app for a fresh sign-in on Try again', async () => {
    (completeBridgeLogin as jest.Mock).mockRejectedValue(codedError('SOMETHING'));
    const { request, reply } = fromApp('client');
    show(request);
    await userEvent.click(await screen.findByRole('button', { name: /Continue/ }));
    await userEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(reply).toHaveBeenCalledWith('error', 'refused', 'SOMETHING');
    expect(requestFreshLogin).toHaveBeenCalledWith(false);
  });

  it('lets a client sign up a key with no account', async () => {
    (completeBridgeLogin as jest.Mock).mockRejectedValue(codedError('USER_NOT_FOUND'));
    show(fromApp('client').request);
    await userEvent.click(await screen.findByRole('button', { name: /Continue/ }));
    await userEvent.click(await screen.findByRole('button', { name: 'Sign up' }));
    expect(requestFreshLogin).toHaveBeenCalledWith(true);
  });

  it('never offers a lawyer the client sign-up', async () => {
    (completeBridgeLogin as jest.Mock).mockRejectedValue(codedError('USER_NOT_FOUND'));
    show(fromApp('lawyer').request);
    await userEvent.click(await screen.findByRole('button', { name: /Continue/ }));
    expect(await screen.findByText(/Finish verification in the MoreInLaw app/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Sign up' })).not.toBeInTheDocument();
  });

  it('offers no retry to an older app that cannot answer one', async () => {
    (completeBridgeLogin as jest.Mock).mockRejectedValue(codedError('SOMETHING'));
    show(fromApp(undefined).request);
    await userEvent.click(await screen.findByRole('button', { name: /Continue/ }));
    await screen.findByText('MoreInLaw couldn’t sign you in');
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
  });
});

describe('BridgePage with nothing to confirm', () => {
  it('says where to open it from', async () => {
    show(null);
    expect(await screen.findByText('Open this page from the MoreInLaw app')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Log in' }));
    expect(await screen.findByText('LOGIN PAGE')).toBeInTheDocument();
  });
});

describe('BridgePage inside the app when its sign-in never arrives', () => {
  // jsdom's window.top cannot be redefined; a different `self` makes the page framed all the same.
  const realSelf = window.self;
  beforeEach(() => {
    jest.useFakeTimers();
    Object.defineProperty(window, 'self', { value: {}, configurable: true });
    sessionStorage.setItem('auth.activeContext', 'lawyer');
  });
  afterEach(() => {
    jest.useRealTimers();
    Object.defineProperty(window, 'self', { value: realSelf, configurable: true });
  });

  // The menu's Clients opened the website's dashboard: the fallback ignored the page asked for.
  it('asks the app once more, then opens the page it was given', async () => {
    useBridgeRequestState.setState({ request: null });
    render(
      <MemoryRouter initialEntries={['/app/bridge?then=%2Fapp%2Fadmin%2Fclients']}>
        <Routes>
          <Route path="/app/bridge" element={<BridgePage />} />
          <Route path="/app/admin/clients" element={<p>CLIENTS PAGE</p>} />
          <Route path="/admin/dashboard" element={<p>WEBSITE DASHBOARD</p>} />
        </Routes>
      </MemoryRouter>
    );
    await act(async () => { jest.advanceTimersByTime(6000); });
    expect(requestFreshLogin).toHaveBeenCalledWith(false);
    expect(screen.queryByText('CLIENTS PAGE')).not.toBeInTheDocument();
    await act(async () => { jest.advanceTimersByTime(6000); });
    expect(screen.getByText('CLIENTS PAGE')).toBeInTheDocument();
  });
});
