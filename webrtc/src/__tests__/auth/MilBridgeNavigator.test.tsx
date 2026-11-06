import { render, screen } from '@testing-library/react';
import { act } from 'react';
import { MemoryRouter, useLocation } from 'react-router-dom';

import MilBridgeNavigator from '../../components/Auth/MilBridgeNavigator';
import { setBridgeHandler, type BridgeRequest } from '../../components/Auth/milBridge';
import { useBridgeRequestState } from '../../components/States/BridgeRequestState';

jest.mock('../../components/Auth/milBridge', () => ({
  ...jest.requireActual('../../components/Auth/milBridge'),
  setBridgeHandler: jest.fn(),
}));
jest.mock('../../components/Utils/apiClient', () => ({ __esModule: true, default: { post: jest.fn() } }));
jest.mock('../../components/Auth/applyLoginSideEffects', () => ({ applyLoginSideEffects: jest.fn() }));

const PUBKEY = 'a'.repeat(64);
const blob = btoa(
  JSON.stringify({ npub: 'npub1whatever', signature: 'sig', event: { pubkey: PUBKEY } })
);

function Where() {
  const { pathname, search } = useLocation();
  return <p data-testid="where">{pathname + search}</p>;
}

const renderAt = (entry: string) => {
  window.history.pushState({}, '', entry);
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <MilBridgeNavigator />
      <Where />
    </MemoryRouter>
  );
};

beforeEach(() => {
  useBridgeRequestState.setState({ request: null });
  (setBridgeHandler as jest.Mock).mockClear();
});

describe('MilBridgeNavigator', () => {
  it('takes a ?vdlogin= link to the bridge page, keeping where it was going', async () => {
    renderAt(`/lawyers?x=1&vdlogin=${blob}`);
    expect(await screen.findByTestId('where')).toHaveTextContent(
      `/app/bridge?then=${encodeURIComponent('/lawyers?x=1')}`
    );
    expect(useBridgeRequestState.getState().request).toMatchObject({
      via: 'link',
      payload: { event: { pubkey: PUBKEY } },
    });
  });

  it('ignores a malformed link', () => {
    renderAt('/lawyers?vdlogin=not-base64-json');
    expect(useBridgeRequestState.getState().request).toBeNull();
    expect(screen.getByTestId('where')).toHaveTextContent('/lawyers');
  });

  it("takes the app's sign-in to the bridge page, even from an older app that loads the home page", async () => {
    renderAt('/');
    const handle = (setBridgeHandler as jest.Mock).mock.calls.find(([fn]) => typeof fn === 'function')[0];
    const request: BridgeRequest = {
      payload: { npub: 'npub1x', signature: 'sig', event: { kind: 1, created_at: 0, tags: [], content: '', pubkey: PUBKEY } },
      via: 'app',
      reply: jest.fn(),
    };
    act(() => handle(request));
    expect(await screen.findByTestId('where')).toHaveTextContent(`/app/bridge?then=${encodeURIComponent('/')}`);
    expect(useBridgeRequestState.getState().request).toBe(request);
  });
});
