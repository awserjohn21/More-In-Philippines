import { render, screen, within } from '@testing-library/react';
import OrganizationShowcase from '../../components/Landing/OrganizationShowcase';
import api from '../../components/Utils/apiClient';

const mockedApi = api as unknown as { get: jest.Mock };

jest.mock('../../components/Utils/apiClient', () => ({
  __esModule: true,
  default: { get: jest.fn() },
  extractApiError: jest.fn(() => 'Could not load organizations.'),
}));

const org = (over = {}) => ({
  coord: `30779:${'a'.repeat(64)}:x`,
  slug: 'x',
  name: 'Org',
  url: 'https://org.test',
  picture: null,
  verified_by_count: 0,
  verified_by_us: false,
  is_self: false,
  ...over,
});

const summary = (orgs: unknown[], name: string | null = 'main-dev Law') => ({
  data: { host: { name, url: null, picture: null, coord: null }, orgs },
});

beforeEach(() => mockedApi.get.mockReset());

describe('OrganizationShowcase', () => {
  it('lists every organization at the top and the verified ones again as a short list below', async () => {
    mockedApi.get.mockResolvedValue(
      summary([
        org({ coord: 'c1', name: 'Zed Org' }),
        org({ coord: 'c2', name: 'Alpha Org', verified_by_count: 2 }),
        org({ coord: 'c3', name: 'Popular Org', verified_by_count: 3, verified_by_us: true }),
      ]),
    );
    render(<OrganizationShowcase />);
    const all = await screen.findByRole('list', { name: 'All organizations' });
    const names = within(all).getAllByRole('listitem').map((n) => n.textContent ?? '');
    expect(names).toHaveLength(3);
    expect(names[0]).toContain('Popular Org');
    expect(names[1]).toContain('Alpha Org');
    expect(names[2]).toContain('Zed Org');

    const verified = screen.getByRole('list', { name: 'Verified by main-dev Law' });
    const rows = within(verified).getAllByRole('listitem');
    expect(rows).toHaveLength(1);
    expect(within(rows[0]).getByText('Popular Org')).toBeInTheDocument();
    expect(within(rows[0]).getByText('Vouched for by 3 firms')).toBeInTheDocument();
    expect(within(rows[0]).getByRole('link', { name: /Visit portal/ })).toHaveAttribute('href', 'https://org.test/');
  });

  it('explains what verified means', async () => {
    mockedApi.get.mockResolvedValue(summary([org()]));
    render(<OrganizationShowcase />);
    expect(await screen.findByRole('heading', { name: 'What does verified mean?' })).toBeInTheDocument();
  });

  it('marks this site instead of offering a visit link', async () => {
    mockedApi.get.mockResolvedValue(summary([org({ coord: 'me', name: 'main-dev Law', is_self: true })]));
    render(<OrganizationShowcase />);
    const all = await screen.findByRole('list', { name: 'All organizations' });
    expect(within(all).getByText('This site')).toBeInTheDocument();
    expect(within(all).queryByRole('link')).not.toBeInTheDocument();
  });

  it('uses the singular for one firm and shows no chip for zero', async () => {
    mockedApi.get.mockResolvedValue(
      summary([org({ coord: 'c1', name: 'One', verified_by_count: 1 }), org({ coord: 'c2', name: 'None' })]),
    );
    render(<OrganizationShowcase />);
    expect(await screen.findByText('✓ Verified by 1 firm')).toBeInTheDocument();
    expect(screen.queryByText(/Verified by 0/)).not.toBeInTheDocument();
  });

  it('opens the site safely and drops non-http(s) links', async () => {
    mockedApi.get.mockResolvedValue(
      summary([org({ coord: 'c1', name: 'Good' }), org({ coord: 'c2', name: 'Bad', url: 'javascript:alert(1)' })]),
    );
    render(<OrganizationShowcase />);
    await screen.findByText('Good');
    const links = screen.getAllByRole('link', { name: 'Visit ↗' });
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveAttribute('href', 'https://org.test/');
    expect(links[0]).toHaveAttribute('target', '_blank');
    expect(links[0]).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('falls back to the product name and shows an empty state per section', async () => {
    mockedApi.get.mockResolvedValue(summary([], null));
    render(<OrganizationShowcase />);
    expect(await screen.findByText('No organizations are listed yet.')).toBeInTheDocument();
    expect(screen.getByText(/has not verified any organization yet/)).toBeInTheDocument();
  });

  it('sums the directory up at a glance, with the share verified by this firm', async () => {
    mockedApi.get.mockResolvedValue(
      summary([
        org({ coord: 'c1', name: 'A', verified_by_us: true, verified_by_count: 2 }),
        org({ coord: 'c2', name: 'B', verified_by_count: 1 }),
        org({ coord: 'c3', name: 'C' }),
      ]),
    );
    render(<OrganizationShowcase />);
    const glance = await screen.findByRole('group', { name: 'Directory summary' });
    const value = (label: string) => within(glance).getByText(label).closest('li')?.querySelector('[data-stat-value]');
    expect(value('Listed')).toHaveTextContent('3');
    expect(value('Verified by us')).toHaveTextContent('1');
    expect(value('Vouched for by a firm')).toHaveTextContent('2');
    expect(within(glance).getByRole('progressbar', { name: '1 of 3 verified by us' })).toBeInTheDocument();
  });

  it('puts a gold seal on each featured organization', async () => {
    mockedApi.get.mockResolvedValue(summary([org({ coord: 'c1', name: 'Sealed', verified_by_us: true })]));
    render(<OrganizationShowcase />);
    const verified = await screen.findByRole('list', { name: 'Verified by main-dev Law' });
    expect(within(verified).getByLabelText('Verified seal')).toBeInTheDocument();
  });

  it('lays out how verification works as three numbered steps', async () => {
    mockedApi.get.mockResolvedValue(summary([org()]));
    render(<OrganizationShowcase />);
    const steps = await screen.findByRole('list', { name: 'How verification works' });
    expect(within(steps).getAllByRole('listitem')).toHaveLength(3);
  });

  it('says what will appear in an empty block', async () => {
    mockedApi.get.mockResolvedValue(summary([], null));
    render(<OrganizationShowcase />);
    expect(await screen.findByText('Organizations this firm verifies appear here.')).toBeInTheDocument();
    expect(screen.getByText('Organizations appear here once they register on their own portal.')).toBeInTheDocument();
  });

  it('shows the API error in an alert', async () => {
    mockedApi.get.mockRejectedValue(new Error('down'));
    render(<OrganizationShowcase />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load organizations.');
  });
});
