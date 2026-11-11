import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ThemeProvider } from '@mui/material';

import AppTopBar from '../../components/Client/AppTopBar';
import api from '../../components/Utils/apiClient';
import { useOwnPictureState, useTokenState } from '../../components/States/AuthStates';
import { lightTheme } from '../../theme';

const mockNavigate = jest.fn();

jest.mock('react-router-dom', () => {
  const actual = jest.requireActual('react-router-dom');
  return {
    ...actual,
    useNavigate: () => mockNavigate,
  };
});

jest.mock('../../components/Utils/apiClient', () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn() },
}));

jest.mock('../../components/Utils/NostrUtilsGlobal', () => ({
  fetchMetadata: jest.fn().mockResolvedValue({ display_name: 'Alice' }),
  convertToHex: jest.fn().mockReturnValue('pubkey-hex'),
}));

const mockedApi = api as unknown as { get: jest.Mock; post: jest.Mock };

describe('AppTopBar account menu', () => {
  beforeEach(() => {
    mockNavigate.mockReset();
    mockedApi.get.mockReset();
    mockedApi.post.mockReset();
    mockedApi.get.mockImplementation((url: string) => {
      if (url === '/db_api/user') return Promise.resolve({ data: { user: { npub: 'npub1clientxxxxxxxxxxxx', display_name: 'Alice' } } });
      if (url === '/api/notifications/unread_count') return Promise.resolve({ data: { count: 0 } });
      if (url === '/api/notifications') return Promise.resolve({ data: [] });
      if (url === '/api/chat/conversations') return Promise.resolve({ data: { conversations: [] } });
      return Promise.reject(new Error(`unexpected url: ${url}`));
    });
    mockedApi.post.mockResolvedValue({ data: {} });
    useTokenState.setState({ npub: 'npub1clientxxxxxxxxxxxx' });
  });

  afterEach(() => {
    useTokenState.setState({ npub: null });
  });

  const renderTopBar = () =>
    render(
      <ThemeProvider theme={lightTheme}>
        <MemoryRouter>
          <AppTopBar activeTab="home" />
        </MemoryRouter>
      </ThemeProvider>
    );

  it('the greeting button says it opens a menu', async () => {
    renderTopBar();
    const trigger = await screen.findByRole('button', { name: /Hi, Alice/ });

    expect(trigger).toHaveAttribute('aria-haspopup', 'menu');
    expect(trigger).toHaveAttribute('aria-expanded', 'false');

    fireEvent.click(trigger);

    expect(trigger).toHaveAttribute('aria-expanded', 'true');
  });

  it('the menu names the client and their role', async () => {
    renderTopBar();
    fireEvent.click(await screen.findByRole('button', { name: /Hi, Alice/ }));

    expect(await screen.findByText('Alice')).toBeInTheDocument();
    expect(screen.getByText(/^Client ·/)).toBeInTheDocument();
  });

  describe('on a phone', () => {
    const realMatchMedia = window.matchMedia;

    beforeEach(() => {
      window.matchMedia = ((query: string) => ({
        matches: query.includes('max-width'),
        media: query,
        onchange: null,
        addListener: jest.fn(),
        removeListener: jest.fn(),
        addEventListener: jest.fn(),
        removeEventListener: jest.fn(),
        dispatchEvent: jest.fn(),
      })) as unknown as typeof window.matchMedia;
    });

    afterEach(() => {
      window.matchMedia = realMatchMedia;
    });

    it('the phone drawer lists Privacy Notice', async () => {
      renderTopBar();
      fireEvent.click(await screen.findByTestId('MenuIcon'));

      fireEvent.click(await screen.findByRole('button', { name: 'Privacy Notice' }));

      expect(mockNavigate).toHaveBeenCalledWith('/privacy');
    });
  });

  describe('profile picture', () => {
    const metadata = () => jest.requireMock('../../components/Utils/NostrUtilsGlobal').fetchMetadata as jest.Mock;

    afterEach(() => {
      metadata().mockResolvedValue({ display_name: 'Alice' });
      useOwnPictureState.setState({ picture: null });
    });

    it('the top-bar avatar shows the saved profile picture', async () => {
      metadata().mockResolvedValue({ display_name: 'Alice', picture: 'https://x/p.png' });
      renderTopBar();

      const img = (await screen.findByTestId('user-avatar')).querySelector('img');
      await waitFor(() => expect(screen.getByTestId('user-avatar').querySelector('img')).toHaveAttribute('src', 'https://x/p.png'));
      expect(img).not.toBeNull();
    });

    it('the avatar updates when the picture changes after a save in Settings', async () => {
      renderTopBar();
      await screen.findByRole('button', { name: /Hi, Alice/ });

      act(() => useOwnPictureState.getState().setPicture('https://x/new.png'));

      expect(screen.getByTestId('user-avatar').querySelector('img')).toHaveAttribute('src', 'https://x/new.png');
    });

    it('keeps the initial when there is no picture', async () => {
      renderTopBar();
      await screen.findByRole('button', { name: /Hi, Alice/ });

      expect(screen.getByTestId('user-avatar').querySelector('img')).toBeNull();
      expect(screen.getByTestId('user-avatar')).toHaveTextContent('A');
    });
  });
});
