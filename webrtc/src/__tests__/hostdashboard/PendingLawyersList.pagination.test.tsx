import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

import api from '../../components/Utils/apiClient';
import PendingLawyersList from '../../components/SuperAdmin/LawyerOnboarding/PendingLawyersList';

jest.mock('../../components/Utils/apiClient', () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn(), delete: jest.fn() },
  extractApiError: jest.fn(() => 'error'),
}));

const mockedApi = api as unknown as { get: jest.Mock; post: jest.Mock; delete: jest.Mock };

type Lawyer = ReturnType<typeof makeLawyers>[number];

/** `n` applications, every third one pending, so the filter counts are predictable. */
function makeLawyers(n: number) {
  return Array.from({ length: n }).map((_, i) => ({
    user_id: i + 1,
    npub: `npub1test${String(i).padStart(3, '0')}`,
    approval_status: i % 3 === 0 ? 'pending' : 'approved',
    rejection_feedback: null as string | null,
    reviewed_at: null,
    full_name: `Lawyer ${i + 1}` as string | null,
    country: 'Philippines',
    lawyer_registry_website: 'example.test',
    classification_label: null as string | null,
    classification_confidence: null as number | null,
    created_at: '2026-06-16T00:00:00Z',
    account_created_at: '2026-06-16T00:00:00Z',
    last_login_at: null,
    submission_id: (i + 1) as number | null,
    submission_status: 'completed',
    profile_pic_url: null,
    has_badge: false,
    badge_request_status: null as 'pending' | 'rejected' | null,
  }));
}

interface ListParams { status: string; page: number; limit: number }

/** What `GET /api/host/lawyers?status&page&limit` answers: one page of the filtered rows,
 *  pending badge requests first, plus the total and the per-status counts. */
function pageOf(all: Lawyer[], { status, page, limit }: ListParams) {
  const filtered = status === 'all' ? all : all.filter((l) => l.approval_status === status);
  const ordered = [...filtered].sort(
    (a, b) => Number(b.badge_request_status === 'pending') - Number(a.badge_request_status === 'pending')
  );
  return {
    items: ordered.slice(page * limit, page * limit + limit),
    total: filtered.length,
    counts: {
      all: all.length,
      pending: all.filter((l) => l.approval_status === 'pending').length,
      approved: all.filter((l) => l.approval_status === 'approved').length,
      rejected: all.filter((l) => l.approval_status === 'rejected').length,
    },
  };
}

function serve(respond: (params: ListParams) => unknown) {
  mockedApi.get.mockImplementation((url: string, config?: { params?: ListParams }) => {
    if (url.includes('lawyer_cleanup')) {
      return Promise.resolve({ data: { enabled: false, updated_at: null, updated_by_user_id: null } });
    }
    if (url.includes('verify_bearer')) return Promise.resolve({ data: { role: 'paralegal' } });
    return Promise.resolve({ data: respond(config?.params as ListParams) });
  });
}

function renderList(lawyers: Lawyer[]) {
  serve((params) => pageOf(lawyers, params));
  return render(
    <MemoryRouter>
      <PendingLawyersList />
    </MemoryRouter>
  );
}

/** Every params object the list endpoint was called with, in order. */
function listRequests(): ListParams[] {
  return mockedApi.get.mock.calls
    .filter(([url]) => url === '/api/host/lawyers')
    .map(([, config]) => config?.params);
}

/** The table body, excluding the `aria-hidden` placeholder filler rows. */
function realRowNames() {
  return screen
    .getAllByRole('row')
    .filter((r) => r.getAttribute('aria-hidden') !== 'true')
    .flatMap((r) => within(r).queryAllByText(/^Lawyer \d+$/).map((el) => el.textContent));
}

function setPhoneWidth(isPhone: boolean) {
  window.matchMedia = jest.fn().mockImplementation((query: string) => ({
    matches: isPhone,
    media: query,
    addEventListener: jest.fn(),
    removeEventListener: jest.fn(),
    addListener: jest.fn(),
    removeListener: jest.fn(),
    dispatchEvent: jest.fn(),
  }));
}

describe('PendingLawyersList pagination', () => {
  beforeEach(() => {
    mockedApi.get.mockReset();
    mockedApi.post.mockReset();
    mockedApi.delete.mockReset();
    // jsdom reports 0px wide, so useMediaQuery('down md') would otherwise pick the phone
    // card path and never render the table.
    setPhoneWidth(false);
  });

  it('asks the server for the first page of six', async () => {
    renderList(makeLawyers(15));

    expect(await screen.findByText('Lawyer 1')).toBeInTheDocument();
    expect(listRequests()[0]).toEqual({ status: 'all', page: 0, limit: 6 });
    expect(realRowNames()).toHaveLength(6);
    expect(screen.getByText('1–6 of 15')).toBeInTheDocument();
    expect(screen.queryByText('Lawyer 7')).not.toBeInTheDocument();
  });

  it('asks for the next page when a page number is clicked', async () => {
    renderList(makeLawyers(15));
    await screen.findByText('Lawyer 1');

    fireEvent.click(screen.getByRole('button', { name: 'Page 2' }));

    await waitFor(() => expect(screen.getByText('7–12 of 15')).toBeInTheDocument());
    expect(listRequests().at(-1)).toEqual({ status: 'all', page: 1, limit: 6 });
    expect(screen.getByText('Lawyer 7')).toBeInTheDocument();
  });

  it('shows the tab counts the server reports, not a count of the rows on screen', async () => {
    const lawyers = makeLawyers(6);
    serve((params) => ({
      ...pageOf(lawyers, params),
      total: 56,
      counts: { all: 56, pending: 18, approved: 34, rejected: 4 },
    }));
    render(<MemoryRouter><PendingLawyersList /></MemoryRouter>);

    expect(await screen.findByRole('button', { name: /^All\s*\(56\)$/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Pending\s*\(18\)$/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Approved\s*\(34\)$/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Rejected\s*\(4\)$/ })).toBeInTheDocument();
    expect(screen.getByText('18 pending · 34 approved · 4 rejected')).toBeInTheDocument();
    expect(screen.getByText('1–6 of 56')).toBeInTheDocument();
  });

  it('asks for the chosen status from its first page when the filter changes', async () => {
    renderList(makeLawyers(15));
    await screen.findByText('Lawyer 1');

    fireEvent.click(screen.getByRole('button', { name: 'Page 3' }));
    await waitFor(() => expect(screen.getByText('13–15 of 15')).toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: /Pending/ }));

    // Without the reset this would ask for page 3 of a five-row list and show nothing.
    await waitFor(() => expect(listRequests().at(-1)).toEqual({ status: 'pending', page: 0, limit: 6 }));
    expect(await screen.findByText('1–5 of 5')).toBeInTheDocument();
  });

  it('pads a short final page with placeholder rows so the panel height is stable', async () => {
    renderList(makeLawyers(15));
    await screen.findByText('Lawyer 1');

    fireEvent.click(screen.getByRole('button', { name: 'Page 3' }));

    await waitFor(() => expect(screen.getByText('13–15 of 15')).toBeInTheDocument());
    expect(realRowNames()).toHaveLength(3);
    // 3 real + 3 filler keeps every page the same height.
    expect(document.querySelectorAll('tbody tr[aria-hidden="true"]')).toHaveLength(3);
    expect(document.querySelectorAll('tbody tr')).toHaveLength(6);
  });

  it('renders no pager when everything fits on one page', async () => {
    renderList(makeLawyers(4));

    expect(await screen.findByText('Lawyer 1')).toBeInTheDocument();
    expect(screen.getByText('1–4 of 4')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Page 1' })).not.toBeInTheDocument();
  });

  it('labels an application with no name as a legacy record', async () => {
    const [first, ...rest] = makeLawyers(2);
    renderList([{ ...first, full_name: null, submission_id: null }, ...rest]);

    expect(await screen.findByText('Unnamed legacy record')).toBeInTheDocument();
    expect(screen.getByText(/Legacy record — imported before AI screening/)).toBeInTheDocument();
  });

  it('pages on a phone too, instead of listing every application', async () => {
    setPhoneWidth(true);
    renderList(makeLawyers(15));

    expect(await screen.findByText('Lawyer 1')).toBeInTheDocument();
    expect(screen.getAllByText(/^Lawyer \d+$/)).toHaveLength(6);
    expect(screen.getByText('1–6 of 15')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Page 2' }));
    expect(await screen.findByText('Lawyer 7')).toBeInTheDocument();
    expect(screen.queryByText('Lawyer 1')).not.toBeInTheDocument();
  });

  it('ignores a slow earlier answer that arrives after a newer one', async () => {
    const lawyers = makeLawyers(15);
    let releaseFirst: () => void = () => {};
    let call = 0;
    mockedApi.get.mockImplementation((url: string, config?: { params?: ListParams }) => {
      if (url !== '/api/host/lawyers') {
        return Promise.resolve({ data: { enabled: false, updated_at: null, updated_by_user_id: null } });
      }
      const body = { data: pageOf(lawyers, config?.params as ListParams) };
      call += 1;
      if (call === 1) return new Promise((resolve) => { releaseFirst = () => resolve(body); });
      return Promise.resolve(body);
    });
    render(<MemoryRouter><PendingLawyersList /></MemoryRouter>);

    // The first (all, page 0) request is still in flight when the filter changes.
    fireEvent.click(await screen.findByRole('button', { name: /Pending/ }));
    expect(await screen.findByText('1–5 of 5')).toBeInTheDocument();

    await act(async () => { releaseFirst(); });

    expect(screen.getByText('1–5 of 5')).toBeInTheDocument();
    expect(screen.queryByText('Lawyer 2')).not.toBeInTheDocument();
  });

  it('asks the server again after deleting, so the counts stay right', async () => {
    const lawyers = makeLawyers(8);
    renderList(lawyers);
    await screen.findByText('Lawyer 1');
    const before = listRequests().length;

    mockedApi.delete.mockImplementation(() => {
      lawyers.splice(0, 1);
      return Promise.resolve({ data: {} });
    });
    fireEvent.click(document.querySelector('[data-testid="DeleteIcon"]')!.closest('button')!);
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));

    await waitFor(() => expect(listRequests().length).toBeGreaterThan(before));
    expect(await screen.findByText('1–6 of 7')).toBeInTheDocument();
    expect(screen.queryByText('Lawyer 1')).not.toBeInTheDocument();
  });
});
