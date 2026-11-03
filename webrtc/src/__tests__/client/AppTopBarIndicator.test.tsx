import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ThemeProvider } from '@mui/material';
import { lighten } from '@mui/material/styles';

import AppTopBar from '../../components/Client/AppTopBar';
import api from '../../components/Utils/apiClient';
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

const mockedApi = api as unknown as { get: jest.Mock; post: jest.Mock };

// jsdom lays nothing out, so each tab button reports a position of its own.
const TAB_BOX: Record<string, { left: number; width: number }> = {
  'client-tab-home': { left: 10, width: 100 },
  'client-tab-consultations': { left: 200, width: 140 },
  'client-tab-messages': { left: 400, width: 100 },
};

describe('AppTopBar tab highlight', () => {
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
    mockNavigate.mockReset();
    mockedApi.get.mockReset();
    mockedApi.post.mockReset();
    mockedApi.get.mockImplementation((url: string) => {
      if (url === '/db_api/user') return Promise.resolve({ data: { user: { npub: 'npub1client', display_name: 'Alice' } } });
      if (url === '/api/notifications/unread_count') return Promise.resolve({ data: { count: 0 } });
      if (url === '/api/notifications') return Promise.resolve({ data: [] });
      if (url === '/api/chat/conversations') return Promise.resolve({ data: { conversations: [] } });
      return Promise.reject(new Error(`unexpected url: ${url}`));
    });
    mockedApi.post.mockResolvedValue({ data: {} });
  });

  const renderTopBar = () =>
    render(
      <ThemeProvider theme={lightTheme}>
        <MemoryRouter>
          <AppTopBar activeTab="home" />
        </MemoryRouter>
      </ThemeProvider>
    );

  it('moves the tab highlight as soon as a tab is clicked, before the page changes', async () => {
    renderTopBar();
    const pill = await screen.findByTestId('tab-indicator');
    expect(pill.style.transform).toBe('translateX(10px)');

    // `navigate` is mocked, so `activeTab` never follows: only the click can move the highlight.
    fireEvent.click(screen.getByRole('button', { name: /My Consultations/ }));

    expect(pill.style.transform).toBe('translateX(200px)');
    expect(pill.style.width).toBe('140px');
    expect(mockNavigate).toHaveBeenCalledWith('/consultations');
  });

  it('slides the tab highlight with a transform', async () => {
    renderTopBar();
    const pill = await screen.findByTestId('tab-indicator');

    expect(pill.style.transition).toContain('transform');
    expect(pill.style.transition).not.toContain('left');
  });

  it('floats the tab highlight inside the bar as a rounded pill', async () => {
    renderTopBar();
    const pill = await screen.findByTestId('tab-indicator');

    expect(pill).toHaveStyle({ top: '50%', height: '56px', borderRadius: '12px' });
  });

  it('keeps the tab highlight cream, a little lighter than the bar text', async () => {
    renderTopBar();
    const pill = await screen.findByTestId('tab-indicator');

    expect(pill).toHaveStyle({ backgroundColor: lighten(lightTheme.palette.brand.onDark, 0.25) });
  });

  it("fades the clicked tab's label in step with the highlight", async () => {
    renderTopBar();
    await screen.findByTestId('tab-indicator');

    const tab = screen.getByRole('button', { name: /My Consultations/ });
    expect(tab).not.toHaveStyle({ color: lightTheme.palette.brand.sidebar });

    // `navigate` is mocked, so `activeTab` stays `home`: only the click can turn this label dark.
    fireEvent.click(tab);

    expect(tab.style.transition).toContain('color 260ms');
    expect(tab).toHaveStyle({ color: lightTheme.palette.brand.sidebar });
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
      renderTopBar();
      const pill = await screen.findByTestId('tab-indicator');
      const tab = screen.getByRole('button', { name: /My Consultations/ });

      expect(pill.style.transition).toBe('none');
      expect(tab.style.transition).toBe('none');

      fireEvent.click(tab);
      expect(pill.style.transform).toBe('translateX(200px)');
    });
  });
});
