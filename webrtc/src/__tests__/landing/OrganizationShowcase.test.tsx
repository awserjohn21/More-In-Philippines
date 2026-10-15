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
const HOST = 'b'.repeat(64);
const OTHER = 'c'.repeat(64);

const entry = (pubkey: string, slug: string, content: object, created_at = 100) => ({
  kind: 30778,
  pubkey,
  created_at,
  tags: [['d', slug]],
  content: JSON.stringify(content),
});

const info = (over = {}) => ({
  maintainer_pubkey: MAINT,
  host_pubkey: HOST,
  relays: ['wss://relay.test'],
  entry_kind: 30778,
  list_kind: 30779,
  list_d: 'organizations',
  listed: [] as string[],
  own: null,
  ...over,
});

beforeEach(() => {
  mockQuerySync.mockReset();
  mockedApi.get.mockReset();
});

describe('OrganizationShowcase', () => {
  it('shows only maintainer-signed entries that the list names, and rejects a forged one', async () => {
    mockedApi.get.mockResolvedValue({ data: info() });
    mockQuerySync.mockImplementation(async (_r: string[], f: { kinds: number[] }) =>
      f.kinds[0] === 30779
        ? [{ kind: 30779, pubkey: HOST, created_at: 5, content: '', tags: [['d', 'organizations'], ['a', `30778:${MAINT}:one`], ['a', `30778:${MAINT}:two`]] }]
        : [
            entry(MAINT, 'one', { name: 'Org One', url: 'https://one.test' }),
            entry(OTHER, 'two', { name: 'Forged Two', url: 'https://evil.test' }),
            entry(MAINT, 'three', { name: 'Unlisted Three' }),
          ],
    );
    render(<OrganizationShowcase />);
    expect(await screen.findByText('Org One')).toBeInTheDocument();
    expect(screen.queryByText('Forged Two')).not.toBeInTheDocument();
    expect(screen.queryByText('Unlisted Three')).not.toBeInTheDocument();
    const link = screen.getByRole('link', { name: 'Visit' });
    expect(link).toHaveAttribute('href', 'https://one.test/');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it("falls back to the API's listed when relays return no list event", async () => {
    mockedApi.get.mockResolvedValue({ data: info({ listed: [`30778:${MAINT}:api-org`] }) });
    mockQuerySync.mockImplementation(async (_r: string[], f: { kinds: number[] }) =>
      f.kinds[0] === 30779 ? [] : [entry(MAINT, 'api-org', { name: 'API Org' })],
    );
    render(<OrganizationShowcase />);
    expect(await screen.findByText('API Org')).toBeInTheDocument();
  });

  it('hides Visit for non-http(s) URLs', async () => {
    mockedApi.get.mockResolvedValue({ data: info({ listed: [`30778:${MAINT}:x`] }) });
    mockQuerySync.mockImplementation(async (_r: string[], f: { kinds: number[] }) =>
      f.kinds[0] === 30779 ? [] : [entry(MAINT, 'x', { name: 'Bad Link', url: 'javascript:alert(1)' })],
    );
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
