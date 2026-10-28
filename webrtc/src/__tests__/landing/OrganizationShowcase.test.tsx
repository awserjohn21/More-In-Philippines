import { render, screen } from '@testing-library/react';
import OrganizationShowcase from '../../components/Landing/OrganizationShowcase';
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
const OTHER = 'c'.repeat(64);

const entry = (pubkey: string, slug: string, content: object, created_at = 100, extra: string[][] = []) => ({
  kind: 30778,
  pubkey,
  created_at,
  tags: [['d', slug], ...extra],
  content: JSON.stringify(content),
});

const info = (over = {}) => ({
  maintainer_pubkey: MAINT,
  relays: ['wss://relay.test'],
  entry_kind: 30778,
  ...over,
});

beforeEach(() => {
  mockQuerySync.mockReset();
  mockedApi.get.mockReset();
});

describe('OrganizationShowcase', () => {
  it('shows listed maintainer-signed entries sorted by name, ignoring other authors and status-tagged entries', async () => {
    mockedApi.get.mockResolvedValue({ data: info() });
    mockQuerySync.mockResolvedValue([
      entry(MAINT, 'zed', { name: 'Zed Org', url: 'https://zed.test' }),
      entry(MAINT, 'one', { name: 'Org One', url: 'https://one.test' }),
      entry(OTHER, 'two', { name: 'Forged Two', url: 'https://evil.test' }),
      entry(MAINT, 'sus', { name: 'Suspended Org' }, 100, [['status', 'suspended']]),
      entry(MAINT, 'gone', { name: 'Removed Org' }, 100, [['status', 'removed']]),
    ]);
    render(<OrganizationShowcase />);
    expect(await screen.findByText('Org One')).toBeInTheDocument();
    expect(screen.queryByText('Forged Two')).not.toBeInTheDocument();
    expect(screen.queryByText('Suspended Org')).not.toBeInTheDocument();
    expect(screen.queryByText('Removed Org')).not.toBeInTheDocument();
    const names = screen.getAllByRole('listitem').map((n) => n.textContent ?? '');
    expect(names[0]).toContain('Org One');
    expect(names[1]).toContain('Zed Org');
    const link = screen.getAllByRole('link', { name: 'Visit' })[0];
    expect(link).toHaveAttribute('href', 'https://one.test/');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    expect(mockQuerySync.mock.calls[0][1]).toMatchObject({ kinds: [30778], authors: [MAINT] });
  });

  it('hides an org whose newest entry is status-tagged, not the older listed revision', async () => {
    mockedApi.get.mockResolvedValue({ data: info() });
    mockQuerySync.mockResolvedValue([
      entry(MAINT, 'x', { name: 'Old Listed' }, 100),
      entry(MAINT, 'x', { name: 'Old Listed' }, 200, [['status', 'suspended']]),
      entry(MAINT, 'y', { name: 'Back Again' }, 100, [['status', 'suspended']]),
      entry(MAINT, 'y', { name: 'Back Again' }, 300),
    ]);
    render(<OrganizationShowcase />);
    expect(await screen.findByText('Back Again')).toBeInTheDocument();
    expect(screen.queryByText('Old Listed')).not.toBeInTheDocument();
  });

  it('hides Visit for non-http(s) URLs', async () => {
    mockedApi.get.mockResolvedValue({ data: info() });
    mockQuerySync.mockResolvedValue([entry(MAINT, 'x', { name: 'Bad Link', url: 'javascript:alert(1)' })]);
    render(<OrganizationShowcase />);
    expect(await screen.findByText('Bad Link')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Visit' })).not.toBeInTheDocument();
  });

  it('shows the empty state and a warning on API failure', async () => {
    mockedApi.get.mockResolvedValue({ data: info({ maintainer_pubkey: null }) });
    const { unmount } = render(<OrganizationShowcase />);
    expect(await screen.findByText('No organizations are listed yet.')).toBeInTheDocument();
    unmount();

    mockedApi.get.mockRejectedValue(new Error('down'));
    render(<OrganizationShowcase />);
    expect(await screen.findByRole('alert')).toHaveTextContent(/Could not load organizations/);
  });
});
