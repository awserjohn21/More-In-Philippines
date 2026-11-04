import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';

import VdBridgeNavigator from '../../components/Auth/VdBridgeNavigator';
import { completeBridgeLogin, setBridgeConfirm } from '../../components/Auth/vdBridge';

jest.mock('../../components/Auth/vdBridge', () => ({
  completeBridgeLogin: jest.fn(() => Promise.resolve('ok')),
  setBridgeConfirm: jest.fn(),
}));
jest.mock('nostr-tools', () => ({
  nip19: { npubEncode: (hex: string) => `npub1${hex}${'0'.repeat(20)}` },
}));

const PUBKEY = 'a'.repeat(64);
const blob = btoa(
  JSON.stringify({ npub: 'npub1whatever', signature: 'sig', event: { pubkey: PUBKEY } })
);

const renderAt = (search: string) => {
  window.history.pushState({}, '', `/${search}`);
  return render(
    <MemoryRouter initialEntries={[`/${search}`]}>
      <VdBridgeNavigator />
    </MemoryRouter>
  );
};

describe('VdBridgeNavigator ?vdlogin=', () => {
  beforeEach(() => {
    (completeBridgeLogin as jest.Mock).mockClear();
    localStorage.clear();
  });

  it('asks before signing in, and signs in only on Continue', async () => {
    renderAt(`?vdlogin=${blob}`);
    expect(await screen.findByText('Sign in from the MoreInLaw app?')).toBeInTheDocument();
    expect(completeBridgeLogin).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(completeBridgeLogin).toHaveBeenCalledTimes(1);
  });

  it('never signs in when cancelled', async () => {
    renderAt(`?vdlogin=${blob}`);
    await userEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    expect(completeBridgeLogin).not.toHaveBeenCalled();
  });

  it('warns when the browser already holds a different account', async () => {
    localStorage.setItem('accountInfo.client', JSON.stringify({ pubkey: 'b'.repeat(64) }));
    renderAt(`?vdlogin=${blob}`);
    expect(await screen.findByText(/already holds a different account/)).toBeInTheDocument();
  });

  it('ignores a malformed link', () => {
    renderAt('?vdlogin=not-base64-json');
    expect(screen.queryByText('Sign in from the MoreInLaw app?')).not.toBeInTheDocument();
    expect(completeBridgeLogin).not.toHaveBeenCalled();
  });
});

describe('VdBridgeNavigator in the MoreInLaw web view', () => {
  const payload = { npub: 'npub1whatever', signature: 'sig', event: { pubkey: PUBKEY } };
  const ask = () => {
    const calls = (setBridgeConfirm as jest.Mock).mock.calls.filter(([fn]) => typeof fn === 'function');
    return calls[calls.length - 1][0] as (p: typeof payload) => Promise<boolean>;
  };

  beforeEach(() => {
    (completeBridgeLogin as jest.Mock).mockClear();
    (setBridgeConfirm as jest.Mock).mockClear();
    localStorage.clear();
  });

  it('asks the same question, and answers yes on Continue', async () => {
    renderAt('');
    const answer = ask()(payload);
    expect(await screen.findByText('Sign in from the MoreInLaw app?')).toBeInTheDocument();
    expect(screen.getByText(/The MoreInLaw app is signing you in/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await expect(answer).resolves.toBe(true);
    // The listener signs in once answered, not the dialog.
    expect(completeBridgeLogin).not.toHaveBeenCalled();
  });

  it('hides the page behind the question with the app\'s own dark background', async () => {
    renderAt('');
    void ask()(payload);
    await screen.findByText('Sign in from the MoreInLaw app?');
    const backdrop = document.querySelector('.MuiBackdrop-root') as HTMLElement;
    expect(backdrop).toHaveStyle({ backgroundColor: 'rgb(18, 24, 27)' });
  });

  it('answers no on Cancel', async () => {
    renderAt('');
    const answer = ask()(payload);
    await screen.findByText('Sign in from the MoreInLaw app?');
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await expect(answer).resolves.toBe(false);
  });
});
