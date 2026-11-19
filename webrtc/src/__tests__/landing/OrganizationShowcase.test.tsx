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
  it('lists only the organizations this firm verified, in one list, and no list of every organization', async () => {
    mockedApi.get.mockResolvedValue(
      summary([
        org({ coord: 'c1', name: 'Zed Org' }),
        org({ coord: 'c2', name: 'Alpha Org', verified_by_count: 2 }),
        org({ coord: 'c3', name: 'Popular Org', verified_by_count: 3, verified_by_us: true }),
      ]),
    );
    render(<OrganizationShowcase />);
    const verified = await screen.findByRole('list', { name: 'Verified by main-dev Law' });
    const rows = within(verified).getAllByRole('listitem');
    expect(rows).toHaveLength(1);
    expect(within(rows[0]).getByText('Popular Org')).toBeInTheDocument();
    expect(within(rows[0]).getByText('Vouched for by 3 firms')).toBeInTheDocument();
    expect(within(rows[0]).getByRole('link', { name: /Visit portal/ })).toHaveAttribute('href', 'https://org.test/');

    expect(screen.queryByRole('list', { name: 'All organizations' })).not.toBeInTheDocument();
    expect(screen.queryByText('Zed Org')).not.toBeInTheDocument();
    expect(screen.queryByText('Alpha Org')).not.toBeInTheDocument();
  });
  it('explains what verified means', async () => {
    mockedApi.get.mockResolvedValue(summary([org()]));
    render(<OrganizationShowcase />);
    expect(await screen.findByRole('heading', { name: 'What does verified mean?' })).toBeInTheDocument();
  });

  it('marks this site instead of offering a visit link', async () => {
    mockedApi.get.mockResolvedValue(
      summary([org({ coord: 'me', name: 'main-dev Law', is_self: true, verified_by_us: true })]),
    );
    render(<OrganizationShowcase />);
    const verified = await screen.findByRole('list', { name: 'Verified by main-dev Law' });
    expect(within(verified).getByText('This site')).toBeInTheDocument();
    expect(within(verified).queryByRole('link')).not.toBeInTheDocument();
  });
  it('uses the singular for one firm and shows nothing for zero', async () => {
    mockedApi.get.mockResolvedValue(
      summary([
        org({ coord: 'c1', name: 'One', verified_by_us: true, verified_by_count: 1 }),
        org({ coord: 'c2', name: 'None', verified_by_us: true }),
      ]),
    );
    render(<OrganizationShowcase />);
    expect(await screen.findByText('Vouched for by 1 firm')).toBeInTheDocument();
    expect(screen.queryByText(/Vouched for by 0/)).not.toBeInTheDocument();
  });
  it('opens the site safely and drops non-http(s) links', async () => {
    mockedApi.get.mockResolvedValue(
      summary([
        org({ coord: 'c1', name: 'Good', verified_by_us: true }),
        org({ coord: 'c2', name: 'Bad', url: 'javascript:alert(1)', verified_by_us: true }),
      ]),
    );
    render(<OrganizationShowcase />);
    await screen.findByText('Good');
    const links = screen.getAllByRole('link', { name: 'Visit portal →' });
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveAttribute('href', 'https://org.test/');
    expect(links[0]).toHaveAttribute('target', '_blank');
    expect(links[0]).toHaveAttribute('rel', 'noopener noreferrer');
  });
  it('falls back to the product name and shows the empty state', async () => {
    mockedApi.get.mockResolvedValue(summary([], null));
    render(<OrganizationShowcase />);
    expect(await screen.findByText(/has not verified any organization yet/)).toBeInTheDocument();
    expect(screen.queryByText('No organizations are listed yet.')).not.toBeInTheDocument();
  });
  it('sums up only what the verified list shows, with no count of unverified organizations', async () => {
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
    expect(value('Verified by us')).toHaveTextContent('1');
    expect(value('Vouched for by a firm')).toHaveTextContent('1');
    expect(within(glance).queryByText('Listed')).not.toBeInTheDocument();
    expect(within(glance).queryByRole('progressbar')).not.toBeInTheDocument();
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

  it('says what will appear in the empty list', async () => {
    mockedApi.get.mockResolvedValue(summary([], null));
    render(<OrganizationShowcase />);
    expect(await screen.findByText('Organizations this firm verifies appear here.')).toBeInTheDocument();
    expect(screen.queryByText(/register on their own portal/)).not.toBeInTheDocument();
  });
  it('shows the API error in an alert', async () => {
    mockedApi.get.mockRejectedValue(new Error('down'));
    render(<OrganizationShowcase />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load organizations.');
  });
});
