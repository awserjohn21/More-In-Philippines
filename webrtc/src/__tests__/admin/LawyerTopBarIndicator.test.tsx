import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ThemeProvider } from '@mui/material';
import { lighten } from '@mui/material/styles';

import LawyerTopBar, { LawyerTab } from '../../components/Admin/LawyerTopBar';
import api from '../../components/Utils/apiClient';
import { lightTheme } from '../../theme';

jest.mock('../../components/Chat/chatLogoutGuard', () => ({ confirmLogoutClearsChat: jest.fn() }));

jest.mock('react-router-dom', () => {
  const actual = jest.requireActual('react-router-dom');
  return {
    ...actual,
    useNavigate: () => jest.fn(),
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

// jsdom lays nothing out, so each tab button reports a position of its own.
const TAB_BOX: Record<string, { left: number; width: number }> = {
  'lawyer-tab-home': { left: 10, width: 100 },
  'lawyer-tab-chat': { left: 400, width: 80 },
};

describe('LawyerTopBar tab highlight', () => {
  let offsetLeft: PropertyDescriptor | undefined;
  let offsetWidth: PropertyDescriptor | undefined;

  beforeAll(() => {
    offsetLeft = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetLeft');
    offsetWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetWidth');
    const boxOf = (el: HTMLElement) => TAB_BOX[el.getAttribute('data-tour') ?? ''];
    Object.defineProperty(HTMLElement.prototype, 'offsetLeft', { configurable: true, get() { return boxOf(this)?.left ?? 0; } });
    Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, get() { return boxOf(this)?.width ?? 0; } });
  });

  afterAll(() => {
    if (offsetLeft) Object.defineProperty(HTMLElement.prototype, 'offsetLeft', offsetLeft);
    if (offsetWidth) Object.defineProperty(HTMLElement.prototype, 'offsetWidth', offsetWidth);
  });

  beforeEach(() => {
    mockedApi.get.mockReset();
    mockedApi.post.mockReset();
    mockedApi.get.mockImplementation((url: string) => {
      if (url === '/db_api/approvals') return Promise.resolve({ data: [] });
      if (url === '/db_api/user') return Promise.resolve({ data: { user: { npub: 'npub1lawyer' } } });
      return Promise.resolve({ data: {} });
    });
    mockedApi.post.mockResolvedValue({ data: {} });
  });

  const renderTopBar = (activeTab: LawyerTab | null) =>
    render(
      <ThemeProvider theme={lightTheme}>
        <MemoryRouter>
          <LawyerTopBar activeTab={activeTab} />
        </MemoryRouter>
      </ThemeProvider>
    );

  const cream = lighten(lightTheme.palette.brand.onDark, 0.25);

  it('floats the tab highlight inside the bar as a cream pill', async () => {
    renderTopBar('home');
    const pill = await screen.findByTestId('tab-indicator');

    expect(pill).toHaveStyle({ top: '50%', height: '56px', borderRadius: '12px', backgroundColor: cream });
  });

  it('uses the same cream on the Chat tab', async () => {
    renderTopBar('chat');
    const pill = await screen.findByTestId('tab-indicator');

    expect(pill).toHaveStyle({ backgroundColor: cream });
  });

  it('fades the active label on the same curve as the pill', async () => {
    renderTopBar('home');
    await screen.findByTestId('tab-indicator');

    const tab = screen.getByRole('button', { name: /Dashboard/ });
    expect(tab.style.transition).toContain('color 260ms');
    expect(tab).toHaveStyle({ color: lightTheme.palette.brand.sidebar });
  });

  it('draws no highlight on pages that are not tabs', () => {
    renderTopBar(null);

    expect(screen.queryByTestId('tab-indicator')).toBeNull();
  });

  describe('for users who ask for reduced motion', () => {
    const realMatchMedia = window.matchMedia;

    beforeEach(() => {
      window.matchMedia = ((query: string) => ({
        matches: query.includes('prefers-reduced-motion'),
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

    it('holds the highlight and labels still', async () => {
      renderTopBar('home');
      const pill = await screen.findByTestId('tab-indicator');
      const tab = screen.getByRole('button', { name: /Dashboard/ });

      expect(pill.style.transition).toBe('none');
      expect(tab.style.transition).toBe('none');
    });
  });
});
