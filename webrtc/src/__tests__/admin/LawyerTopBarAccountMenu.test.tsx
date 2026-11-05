import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ThemeProvider } from '@mui/material';

import LawyerTopBar from '../../components/Admin/LawyerTopBar';
import api from '../../components/Utils/apiClient';
import { useTokenState } from '../../components/States/AuthStates';
import { lightTheme } from '../../theme';

jest.mock('../../components/Chat/chatLogoutGuard', () => ({ confirmLogoutClearsChat: jest.fn() }));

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
  fetchMetadata: jest.fn().mockResolvedValue({ display_name: 'Lawyer Alice' }),
  convertToHex: jest.fn().mockReturnValue('pubkey-hex'),
}));

const mockedApi = api as unknown as { get: jest.Mock; post: jest.Mock };

describe('LawyerTopBar account menu', () => {
  beforeEach(() => {
    mockNavigate.mockReset();
    mockedApi.get.mockReset();
    mockedApi.post.mockReset();
    mockedApi.get.mockImplementation((url: string) => {
      if (url === '/db_api/approvals') return Promise.resolve({ data: [] });
      if (url === '/db_api/user') return Promise.resolve({ data: { user: { npub: 'npub1lawyerxxxxxxxxxxxx' } } });
      return Promise.resolve({ data: {} });
    });
    mockedApi.post.mockResolvedValue({ data: {} });
    useTokenState.setState({ npub: 'npub1lawyerxxxxxxxxxxxx' });
  });

  afterEach(() => {
    useTokenState.setState({ npub: null });
  });

  const renderTopBar = () =>
    render(
      <ThemeProvider theme={lightTheme}>
        <MemoryRouter>
          <LawyerTopBar activeTab="home" />
        </MemoryRouter>
      </ThemeProvider>
    );

  it('the avatar button says it opens a menu', async () => {
    renderTopBar();
    const trigger = await screen.findByRole('button', { name: 'Lawyer Alice' });

    expect(trigger).toHaveAttribute('aria-haspopup', 'menu');
    expect(trigger).toHaveAttribute('aria-expanded', 'false');

    fireEvent.click(trigger);

    expect(trigger).toHaveAttribute('aria-expanded', 'true');
  });

  it('the menu shows the Attorney role', async () => {
    renderTopBar();
    fireEvent.click(await screen.findByRole('button', { name: 'Lawyer Alice' }));

    expect(await screen.findByText(/^Attorney ·/)).toBeInTheDocument();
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
});
