/** /organizations lists the directory as a grid; the public nav links there instead of /lawyers. */

import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import OrganizationsPage from '../../components/Organizations/OrganizationsPage';
import PublicNav from '../../components/Misc/PublicNav';
import api from '../../components/Utils/apiClient';

const mockedApi = api as unknown as { get: jest.Mock };
const mockQuerySync = jest.fn();

jest.mock('nostr-tools', () => ({
  SimplePool: jest.fn().mockImplementation(() => ({
    querySync: (...args: unknown[]) => mockQuerySync(...args),
    close: jest.fn(),
  })),
}));
jest.mock('../../components/Utils/apiClient', () => ({
  __esModule: true,
  default: { get: jest.fn() },
}));

const MAINT = 'a'.repeat(64);

function Where() {
  return <div data-testid="path">{useLocation().pathname}</div>;
}

describe('organizations page', () => {
  it('shows listed organizations in a grid', async () => {
    mockedApi.get.mockResolvedValue({
      data: {
        maintainer_pubkey: MAINT,
        host_pubkey: null,
        relays: ['wss://relay.test'],
        entry_kind: 30778,
        list_kind: 30779,
        list_d: 'organizations',
        listed: [`30778:${MAINT}:main-dev`],
        own: null,
      },
    });
    mockQuerySync.mockResolvedValue([
      { kind: 30778, pubkey: MAINT, created_at: 1, tags: [['d', 'main-dev']], content: JSON.stringify({ name: 'main-dev Law', url: 'https://main-org.com' }) },
    ]);

    render(
      <MemoryRouter>
        <OrganizationsPage />
      </MemoryRouter>,
    );

    expect(screen.getByRole('heading', { name: 'Organizations' })).toBeInTheDocument();
    const list = await screen.findByRole('list', { name: 'Organizations' });
    expect(await within(list).findByText('main-dev Law')).toBeInTheDocument();
    // Grid mode: not a keyboard-scrolled row.
    expect(list).not.toHaveAttribute('tabindex');
  });

  it('nav links to /organizations', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <Routes>
          <Route path="/" element={<PublicNav />} />
          <Route path="*" element={<Where />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.queryByText('Browse Attorneys')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Organizations' }));
    expect(screen.getByTestId('path')).toHaveTextContent('/organizations');
  });
});
