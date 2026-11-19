import { act, configure, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

// Several of these click through four or five full MUI table renders; on a busy CI runner a
// single wait can pass the 1 s default (seen: "pads a short final page" at 1.5 s). Jest
// gives each test file its own module registry, so neither setting leaks into other suites.
jest.setTimeout(30_000);
configure({ asyncUtilTimeout: 5_000 });

import api from '../../components/Utils/apiClient';
import PendingLawyersList from '../../components/SuperAdmin/LawyerOnboarding/PendingLawyersList';

jest.mock('../../components/Utils/apiClient', () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn(), delete: jest.fn() },
  extractApiError: jest.fn(() => 'error'),
}));

const mockedApi = api as unknown as { get: jest.Mock; post: jest.Mock; delete: jest.Mock };

const DAY = 86_400_000;
const daysAgo = (n: number) => new Date(Date.now() - n * DAY).toISOString();

interface Lawyer {
  user_id: number;
  npub: string;
  approval_status: 'pending' | 'approved' | 'rejected';
  rejection_feedback: string | null;
  reviewed_at: string | null;
  full_name: string | null;
  country: string | null;
  lawyer_registry_website: string | null;
  classification_label: string | null;
  classification_confidence: number | null;
  created_at: string | null;
  account_created_at: string | null;
  last_login_at: string | null;
  submission_id: number | null;
  submission_status: string | null;
  profile_pic_url: string | null;
  has_badge: boolean;
  badge_request_status: 'pending' | 'rejected' | null;
}

let nextId = 1;
function lawyer(status: Lawyer['approval_status'], name: string | null, submittedDaysAgo: number | null, extra: Partial<Lawyer> = {}): Lawyer {
  const id = nextId++;
  return {
    user_id: id,
    npub: `npub1test${String(id).padStart(3, '0')}xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx`,
    approval_status: status,
    rejection_feedback: null,
    reviewed_at: null,
    full_name: name,
    country: name ? 'Philippines' : null,
    lawyer_registry_website: name ? 'example.test' : null,
    classification_label: null,
    classification_confidence: null,
    created_at: submittedDaysAgo === null ? null : daysAgo(submittedDaysAgo),
    account_created_at: daysAgo(200),
    last_login_at: null,
    submission_id: submittedDaysAgo === null ? null : id,
    submission_status: submittedDaysAgo === null ? null : 'pending',
    profile_pic_url: null,
    has_badge: false,
    badge_request_status: null,
    ...extra,
  };
}

/** The local data's shape: 6 to review, 12 legacy pending, 34 approved, 4 rejected. */
function localData(): Lawyer[] {
  nextId = 1;
  return [
    ...[1, 6, 9, 12, 15, 18].map((d, i) => lawyer('pending', `Reviewee ${i + 1}`, d)),
    ...Array.from({ length: 12 }, () => lawyer('pending', null, null)),
    ...Array.from({ length: 14 }, (_, i) => lawyer('approved', `Approved ${i + 1}`, 30 + i)),
    ...Array.from({ length: 20 }, () => lawyer('approved', null, null)),
    ...Array.from({ length: 2 }, (_, i) => lawyer('rejected', `Rejected ${i + 1}`, 60 + i)),
    ...Array.from({ length: 2 }, () => lawyer('rejected', null, null)),
  ];
}

interface ListParams { status: string; page: number; limit: number; q?: string }

/** What `GET /api/host/lawyers?status&q&page&limit` answers. */
function pageOf(all: Lawyer[], { status, page, limit, q }: ListParams) {
  const pending = all.filter((l) => l.approval_status === 'pending');
  const byTab: Record<string, Lawyer[]> = {
    needs_review: pending
      .filter((l) => l.submission_id !== null)
      .sort((a, b) => Date.parse(a.created_at!) - Date.parse(b.created_at!)),
    no_submission: pending.filter((l) => l.submission_id === null),
    approved: all.filter((l) => l.approval_status === 'approved'),
    rejected: all.filter((l) => l.approval_status === 'rejected'),
    all,
  };
  const needle = q?.toLowerCase();
  const filtered = byTab[status]
    .filter((l) => !needle || (l.full_name ?? '').toLowerCase().includes(needle) || l.npub.includes(needle))
    .sort((a, b) => Number(b.badge_request_status === 'pending') - Number(a.badge_request_status === 'pending'));
  return {
    items: filtered.slice(page * limit, page * limit + limit),
    total: filtered.length,
    counts: {
      all: all.length,
      pending: pending.length,
      needs_review: byTab.needs_review.length,
      no_submission: byTab.no_submission.length,
      approved: byTab.approved.length,
      rejected: byTab.rejected.length,
      badge_requests: all.filter((l) => l.badge_request_status === 'pending').length,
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

function renderList(lawyers: Lawyer[] = localData()) {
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

/** Page numbers in the pager, in order, with "…" where pages are skipped. */
function pagerStrip() {
  return Array.from(document.querySelectorAll('[data-pager-item]')).map((el) => el.textContent);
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

describe('PendingLawyersList review queue', () => {
  beforeEach(() => {
    mockedApi.get.mockReset();
    mockedApi.post.mockReset();
    mockedApi.delete.mockReset();
    // jsdom reports 0px wide, so useMediaQuery('down md') would otherwise pick the phone
    // layout and never render the table.
    setPhoneWidth(false);
  });

  it('opens on the applications that need review, oldest first', async () => {
    renderList();

    expect(await screen.findByText('Reviewee 6')).toBeInTheDocument();
    expect(listRequests()[0]).toEqual({ status: 'needs_review', page: 0, limit: 6 });
    expect(screen.getByRole('button', { name: /^Needs review\s*\(6\)$/ })).toHaveAttribute('aria-pressed', 'true');
    const names = screen.getAllByText(/^Reviewee \d$/).map((el) => el.textContent);
    expect(names).toEqual(['Reviewee 1', 'Reviewee 2', 'Reviewee 3', 'Reviewee 4', 'Reviewee 5', 'Reviewee 6'].reverse());
  });

  it('shows each application as one pill: pending, and how long it has waited', async () => {
    renderList();

    expect(await screen.findByText('18 days')).toBeInTheDocument();
    expect(screen.getByText('1 day')).toBeInTheDocument();
    expect(screen.getAllByText('Pending')).toHaveLength(6);
    expect(screen.getByRole('columnheader', { name: 'Status' })).toBeInTheDocument();
  });

  it('pairs an approval with its badge state in the same pill', async () => {
    const data = localData();
    data[18].badge_request_status = 'pending';
    data[19].has_badge = true;
    data[20].badge_request_status = 'rejected';
    renderList(data);
    await screen.findByText('Reviewee 1');

    fireEvent.click(screen.getByRole('button', { name: /^Approved/ }));

    expect(await screen.findByText('Badge requested')).toBeInTheDocument();
    expect(screen.getByText('Badge ✓')).toBeInTheDocument();
    expect(screen.getByText('Badge rejected')).toBeInTheDocument();
    expect(screen.getAllByText('Approved').length).toBeGreaterThanOrEqual(3);
  });

  it('marks pending accounts that have nothing submitted', async () => {
    renderList();
    await screen.findByText('Reviewee 1');

    fireEvent.click(screen.getByRole('button', { name: /^Pending, no submission/ }));

    expect(await screen.findAllByText('No submission')).toHaveLength(6);
  });

  it('shows every tab with the count the server reports', async () => {
    renderList();
    await screen.findByText('Reviewee 1');

    for (const name of [/^Pending, no submission\s*\(12\)$/, /^Approved\s*\(34\)$/, /^Rejected\s*\(4\)$/, /^All\s*\(56\)$/]) {
      expect(screen.getByRole('button', { name })).toBeInTheDocument();
    }
  });

  it('asks for a tab from its first page', async () => {
    renderList();
    await screen.findByText('Reviewee 1');

    fireEvent.click(screen.getByRole('button', { name: /^Approved/ }));

    await waitFor(() => expect(listRequests().at(-1)).toEqual({ status: 'approved', page: 0, limit: 6 }));
    expect(await screen.findByText('1–6 of 34')).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Status' })).toBeInTheDocument();
  });

  it('explains the no-submission tab', async () => {
    renderList();
    await screen.findByText('Reviewee 1');

    fireEvent.click(screen.getByRole('button', { name: /^Pending, no submission/ }));

    expect(await screen.findByText(/imported before verification existed/)).toBeInTheDocument();
    expect((await screen.findAllByText('Legacy · no submission')).length).toBeGreaterThan(0);
  });

  it('uses option A’s pager, with gaps', async () => {
    renderList();
    await screen.findByText('Reviewee 1');
    fireEvent.click(screen.getByRole('button', { name: /^Approved/ }));
    await screen.findByText('1–6 of 34');

    expect(pagerStrip()).toEqual(['‹', '1', '2', '3', '…', '6', '›']);

    fireEvent.click(screen.getByRole('button', { name: 'Page 6' }));

    expect(await screen.findByText('31–34 of 34')).toBeInTheDocument();
    expect(listRequests().at(-1)).toEqual({ status: 'approved', page: 5, limit: 6 });
    expect(pagerStrip()).toEqual(['‹', '1', '…', '4', '5', '6', '›']);
  });

  // The search box waits 300 ms before searching. On first load nothing has been typed, so
  // that wait must not reset a page picked in the meantime: it did, and Page 6 bounced back
  // to page 1 whenever the click came quickly enough.
  it('keeps a page picked before the search delay runs out', async () => {
    jest.useFakeTimers();
    try {
      renderList();
      await act(async () => {});
      fireEvent.click(screen.getByRole('button', { name: /^Approved/ }));
      await act(async () => {});
      fireEvent.click(screen.getByRole('button', { name: 'Page 6' }));
      await act(async () => {});
      await act(async () => { jest.advanceTimersByTime(400); });

      expect(listRequests().at(-1)).toEqual({ status: 'approved', page: 5, limit: 6 });
      expect(screen.getByText('31–34 of 34')).toBeInTheDocument();
    } finally {
      jest.useRealTimers();
    }
  });

  it('pads a short final page so the panel height is stable', async () => {
    renderList();
    await screen.findByText('Reviewee 1');
    fireEvent.click(screen.getByRole('button', { name: /^Approved/ }));
    await screen.findByText('1–6 of 34');
    fireEvent.click(screen.getByRole('button', { name: 'Page 6' }));
    await screen.findByText('31–34 of 34');

    expect(document.querySelectorAll('tbody tr[aria-hidden="true"]')).toHaveLength(2);
    expect(document.querySelectorAll('tbody tr')).toHaveLength(6);
  });

  it('draws no pager when everything fits on one page', async () => {
    renderList();

    expect(await screen.findByText('1–6 of 6')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Page 1' })).not.toBeInTheDocument();
  });

  it('searches on the server once typing pauses', async () => {
    renderList();
    await screen.findByText('Reviewee 1');
    const search = screen.getByRole('searchbox', { name: 'Search applications' });

    fireEvent.change(search, { target: { value: 'Rev' } });
    fireEvent.change(search, { target: { value: 'Reviewee 3' } });

    await waitFor(() => expect(listRequests().at(-1)).toEqual({ status: 'needs_review', page: 0, limit: 6, q: 'Reviewee 3' }));
    expect(listRequests().filter((p) => p.q !== undefined)).toHaveLength(1);
    expect(await screen.findByText('1–1 of 1')).toBeInTheDocument();
  });

  it('clears the search box from its own button', async () => {
    renderList();
    await screen.findByText('Reviewee 1');
    expect(screen.queryByRole('button', { name: 'Clear search text' })).not.toBeInTheDocument();

    fireEvent.change(screen.getByRole('searchbox', { name: 'Search applications' }), { target: { value: 'Reviewee 3' } });
    await waitFor(() => expect(listRequests().at(-1)?.q).toBe('Reviewee 3'));
    fireEvent.click(screen.getByRole('button', { name: 'Clear search text' }));

    expect(screen.getByRole('searchbox', { name: 'Search applications' })).toHaveValue('');
    await waitFor(() => expect(listRequests().at(-1)).toEqual({ status: 'needs_review', page: 0, limit: 6 }));
  });

  it('offers to clear a search that finds nothing', async () => {
    renderList();
    await screen.findByText('Reviewee 1');

    fireEvent.change(screen.getByRole('searchbox', { name: 'Search applications' }), { target: { value: 'nobody' } });

    expect(await screen.findByText('No applications match “nobody”')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    await waitFor(() => expect(listRequests().at(-1)).toEqual({ status: 'needs_review', page: 0, limit: 6 }));
  });

  it('flags waiting badge requests and jumps to them', async () => {
    const data = localData();
    data[20].badge_request_status = 'pending';
    data[21].badge_request_status = 'pending';
    renderList(data);

    expect(await screen.findByText('2 approved lawyers are waiting for a badge decision.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Review badge requests' }));

    await waitFor(() => expect(listRequests().at(-1)).toEqual({ status: 'approved', page: 0, limit: 6 }));
    expect(await screen.findAllByRole('button', { name: 'Approve Badge' })).toHaveLength(2);
  });

  it('keeps the AI screening column', async () => {
    renderList();
    await screen.findByText('Reviewee 1');

    expect(screen.getByRole('columnheader', { name: 'AI screening' })).toBeInTheDocument();
  });

  it('labels an application with no name as a legacy record', async () => {
    renderList();
    await screen.findByText('Reviewee 1');
    fireEvent.click(screen.getByRole('button', { name: /^Pending, no submission/ }));

    expect((await screen.findAllByText('Unnamed legacy record')).length).toBeGreaterThan(0);
  });

  it('names the lawyer on the ⋯ menu and offers only Copy npub and Delete', async () => {
    renderList();
    await screen.findByText('Reviewee 6');
    fireEvent.click(screen.getByRole('button', { name: /^Rejected/ }));
    await screen.findByText('Rejected 1');

    fireEvent.click(screen.getAllByRole('button', { name: /^More actions/ })[0]);

    const menu = await screen.findByRole('menu');
    expect(within(menu).getByText('Rejected 1')).toBeInTheDocument();
    expect(within(menu).getAllByRole('menuitem').map((el) => el.textContent)).toEqual([
      'Copy npub',
      'Delete application…Removes the account and its files',
    ]);
    expect(within(menu).queryByText('Open in a new tab')).not.toBeInTheDocument();
  });

  it('keeps Delete in the ⋯ menu for a rejected application and asks before deleting', async () => {
    const data = localData();
    renderList(data);
    await screen.findByText('Reviewee 6');
    fireEvent.click(screen.getByRole('button', { name: /^Rejected/ }));
    await screen.findByText('Rejected 1');
    const before = listRequests().length;

    fireEvent.click(screen.getAllByRole('button', { name: /^More actions/ })[0]);
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Delete application…' }));
    expect(mockedApi.delete).not.toHaveBeenCalled();

    mockedApi.delete.mockImplementation(() => {
      data.splice(data.findIndex((l) => l.full_name === 'Rejected 1'), 1);
      return Promise.resolve({ data: {} });
    });
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));

    await waitFor(() => expect(listRequests().length).toBeGreaterThan(before));
    expect(await screen.findByText('1–3 of 3')).toBeInTheDocument();
    expect(screen.queryByText('Rejected 1')).not.toBeInTheDocument();
  });

  it('ignores a slow earlier answer that arrives after a newer one', async () => {
    const data = localData();
    let releaseFirst: () => void = () => {};
    let call = 0;
    mockedApi.get.mockImplementation((url: string, config?: { params?: ListParams }) => {
      if (url !== '/api/host/lawyers') {
        return Promise.resolve({ data: { enabled: false, updated_at: null, updated_by_user_id: null } });
      }
      const body = { data: pageOf(data, config?.params as ListParams) };
      call += 1;
      if (call === 1) return new Promise((resolve) => { releaseFirst = () => resolve(body); });
      return Promise.resolve(body);
    });
    render(<MemoryRouter><PendingLawyersList /></MemoryRouter>);

    // The first (needs review) request is still in flight when the tab changes.
    fireEvent.click(await screen.findByRole('button', { name: /^Rejected/ }));
    expect(await screen.findByText('1–4 of 4')).toBeInTheDocument();

    await act(async () => { releaseFirst(); });

    expect(screen.getByText('1–4 of 4')).toBeInTheDocument();
    expect(screen.queryByText('Reviewee 1')).not.toBeInTheDocument();
  });

  describe('on a phone', () => {
    beforeEach(() => setPhoneWidth(true));

    it('picks the filter from a bottom sheet instead of a row of tabs', async () => {
      renderList();
      await screen.findByText('Reviewee 1');
      expect(screen.queryByRole('button', { name: /^Approved\s*\(34\)$/ })).not.toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: /^Show/ }));
      const sheet = await screen.findByRole('dialog', { name: 'Show' });
      fireEvent.click(within(sheet).getByRole('button', { name: /^Approved/ }));

      await waitFor(() => expect(listRequests().at(-1)).toEqual({ status: 'approved', page: 0, limit: 6 }));
      await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Show' })).not.toBeInTheDocument());
      expect(screen.getByRole('button', { name: /^Show/ })).toHaveTextContent('Approved');
    });

    it('pages with Previous and Next', async () => {
      renderList();
      await screen.findByText('Reviewee 1');
      fireEvent.click(screen.getByRole('button', { name: /^Show/ }));
      fireEvent.click(within(await screen.findByRole('dialog', { name: 'Show' })).getByRole('button', { name: /^Approved/ }));
      await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Show' })).not.toBeInTheDocument());

      expect(await screen.findByText('Page 1 of 6')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Previous page' })).toBeDisabled();
      fireEvent.click(screen.getByRole('button', { name: 'Next page' }));

      expect(await screen.findByText('Page 2 of 6')).toBeInTheDocument();
      expect(listRequests().at(-1)).toEqual({ status: 'approved', page: 1, limit: 6 });
    });

    it('opens the ⋯ actions as a sheet', async () => {
      renderList();
      await screen.findByText('Reviewee 1');
      fireEvent.click(screen.getByRole('button', { name: /^Show/ }));
      fireEvent.click(within(await screen.findByRole('dialog', { name: 'Show' })).getByRole('button', { name: /^Rejected/ }));
      await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Show' })).not.toBeInTheDocument());
      await screen.findByText('Rejected 1');

      fireEvent.click(screen.getAllByRole('button', { name: /^More actions/ })[0]);

      const sheet = await screen.findByRole('dialog', { name: 'Rejected 1' });
      expect(within(sheet).getByRole('button', { name: 'Delete application…' })).toBeInTheDocument();
      expect(within(sheet).getByRole('button', { name: 'Copy npub' })).toBeInTheDocument();
      expect(within(sheet).getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
      expect(within(sheet).queryByText('Open in a new tab')).not.toBeInTheDocument();
    });
  });
});

describe('PendingLawyersList delete option', () => {
  beforeEach(() => {
    mockedApi.get.mockReset();
    mockedApi.post.mockReset();
    mockedApi.delete.mockReset();
    setPhoneWidth(false);
  });

  async function openMenuOnTab(tab: RegExp, firstRow: string) {
    renderList();
    await screen.findByText('Reviewee 1');
    if (tab.source !== '^Needs review') fireEvent.click(screen.getByRole('button', { name: tab }));
    await screen.findAllByText(firstRow);
    fireEvent.click(screen.getAllByRole('button', { name: /^More actions/ })[0]);
    return screen.findByRole('menu');
  }

  it('offers no Delete for an application under review', async () => {
    const menu = await openMenuOnTab(/^Needs review/, 'Reviewee 1');

    expect(within(menu).getByRole('menuitem', { name: 'Copy npub' })).toBeInTheDocument();
    expect(within(menu).queryByRole('menuitem', { name: /Delete application/ })).not.toBeInTheDocument();
  });

  it('offers no Delete for an approved lawyer', async () => {
    const menu = await openMenuOnTab(/^Approved/, 'Approved 1');

    expect(within(menu).getByRole('menuitem', { name: 'Copy npub' })).toBeInTheDocument();
    expect(within(menu).queryByRole('menuitem', { name: /Delete application/ })).not.toBeInTheDocument();
  });

  it('offers Delete for a rejected application', async () => {
    const menu = await openMenuOnTab(/^Rejected/, 'Rejected 1');

    expect(within(menu).getByRole('menuitem', { name: /Delete application/ })).toBeInTheDocument();
  });

  it('offers Delete for a pending account with nothing submitted', async () => {
    const menu = await openMenuOnTab(/^Pending, no submission/, 'Unnamed legacy record');

    expect(within(menu).getByRole('menuitem', { name: /Delete application/ })).toBeInTheDocument();
  });

  it('offers no Delete in the phone sheet for an application under review', async () => {
    setPhoneWidth(true);
    renderList();
    await screen.findByText('Reviewee 1');

    fireEvent.click(screen.getAllByRole('button', { name: /^More actions/ })[0]);

    const sheet = await screen.findByRole('dialog', { name: 'Reviewee 6' });
    expect(within(sheet).getByRole('button', { name: 'Copy npub' })).toBeInTheDocument();
    expect(within(sheet).queryByRole('button', { name: 'Delete application…' })).not.toBeInTheDocument();
  });
});
