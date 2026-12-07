import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ThemeProvider } from '@mui/material';
import { decomposeColor, getContrastRatio, type Theme } from '@mui/material/styles';

import AccountMenu, { logoutColor, logoutHint } from '../../components/Misc/AccountMenu';
import { showAlert } from '../../components/Utils/AlertContext';
import { shortNpub } from '../../components/Utils/npubDisplay';
import { applyBranding, darkTheme, embedTheme, lightTheme } from '../../theme';

// The hint tracks the chat transport, so this file pins it to the encrypted one.
jest.mock('../../config/api', () => ({ CHAT_TRANSPORT: 'mls' }));

jest.mock('../../components/Utils/AlertContext', () => ({ showAlert: jest.fn() }));

const mockNavigate = jest.fn();
jest.mock('react-router-dom', () => {
  const actual = jest.requireActual('react-router-dom');
  return { ...actual, useNavigate: () => mockNavigate };
});

const NPUB = 'npub1x7kmzcw0t4s9v3u8y2h6d5a7p1l0e4r9j3c8n6g2q9f2';

describe('AccountMenu', () => {
  const anchor = document.createElement('button');
  const onClose = jest.fn();
  const onLogout = jest.fn();

  beforeAll(() => {
    document.body.appendChild(anchor);
  });

  beforeEach(() => {
    mockNavigate.mockReset();
    onClose.mockReset();
    onLogout.mockReset();
    (showAlert as jest.Mock).mockReset();
  });

  const renderMenu = (npub: string | null = NPUB) =>
    render(
      <ThemeProvider theme={lightTheme}>
        <MemoryRouter>
          <AccountMenu
            id="account-menu"
            anchorEl={anchor}
            onClose={onClose}
            name="Alice"
            roleLabel="Client"
            npub={npub}
            profilePath="/profile"
            onLogout={onLogout}
          />
        </MemoryRouter>
      </ThemeProvider>
    );

  const stubClipboard = (writeText: jest.Mock) =>
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });

  it('shows the signed-in name, role and shortened key', () => {
    renderMenu();

    expect(screen.getByText('Alice')).toBeInTheDocument();
    expect(screen.getByText(`Client · ${shortNpub(NPUB)}`)).toBeInTheDocument();
  });

  it('copies the full key and confirms', async () => {
    const writeText = jest.fn().mockResolvedValue(undefined);
    stubClipboard(writeText);
    renderMenu();

    fireEvent.click(screen.getByRole('button', { name: 'Copy public key' }));

    await waitFor(() => expect(showAlert).toHaveBeenCalledWith('Public key copied', 'success'));
    expect(writeText).toHaveBeenCalledWith(NPUB);
  });

  it('reports a failed copy', async () => {
    stubClipboard(jest.fn().mockRejectedValue(new Error('denied')));
    renderMenu();

    fireEvent.click(screen.getByRole('button', { name: 'Copy public key' }));

    await waitFor(() =>
      expect(showAlert).toHaveBeenCalledWith(
        "Couldn't copy your public key. It is also on your Profile page.",
        'danger'
      )
    );
  });

  it('shows the role without a key line when there is no npub', () => {
    renderMenu(null);

    expect(screen.getByText('Client')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Copy public key' })).toBeNull();
  });

  it('Profile and Privacy Notice close the menu and navigate', () => {
    renderMenu();

    fireEvent.click(screen.getByRole('menuitem', { name: 'Profile' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(mockNavigate).toHaveBeenLastCalledWith('/profile');

    fireEvent.click(screen.getByRole('menuitem', { name: 'Privacy Notice' }));
    expect(onClose).toHaveBeenCalledTimes(2);
    expect(mockNavigate).toHaveBeenLastCalledWith('/privacy');
  });

  it('Logout keeps its exact name and is described by the hint', () => {
    renderMenu();

    expect(screen.getByRole('menuitem', { name: 'Logout' })).toHaveAccessibleDescription(
      'Removes chat history from this device'
    );
  });

  it('Logout closes the menu then calls onLogout', () => {
    const order: string[] = [];
    onClose.mockImplementation(() => order.push('close'));
    onLogout.mockImplementation(() => order.push('logout'));
    renderMenu();

    fireEvent.click(screen.getByRole('menuitem', { name: 'Logout' }));

    expect(order).toEqual(['close', 'logout']);
  });

  it('logoutHint returns the hint only for encrypted chat', () => {
    expect(logoutHint('mls')).toBe('Removes chat history from this device');
    expect(logoutHint('websocket')).toBeNull();
    expect(logoutHint('nostr')).toBeNull();
  });
});

// error.light is a translucent tint in this theme, so a logout drawn in it vanished into the panel.
describe('logoutColor', () => {
  const branded = { accent_color: '#1F5C99', sidebar_color: '#22303A', highlight_color: '#C9A24A' };
  const themes: [string, Theme][] = [
    ['light', lightTheme],
    ['dark', darkTheme],
    ['the phone app', embedTheme],
    ['branded light', applyBranding(lightTheme, branded)],
    ['branded dark', applyBranding(darkTheme, branded)],
  ];

  it.each(themes)('is a solid colour readable on the menu in %s', (_, theme) => {
    const colour = logoutColor(theme);
    const alpha = decomposeColor(colour).values[3];
    expect(alpha === undefined || alpha === 1).toBe(true);
    expect(getContrastRatio(colour, theme.palette.background.paper)).toBeGreaterThanOrEqual(4.5);
  });
});
