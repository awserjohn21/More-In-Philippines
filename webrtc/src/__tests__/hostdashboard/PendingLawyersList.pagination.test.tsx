import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

import api from '../../components/Utils/apiClient';
import PendingLawyersList from '../../components/SuperAdmin/LawyerOnboarding/PendingLawyersList';

jest.mock('../../components/Utils/apiClient', () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn(), delete: jest.fn() },
  extractApiError: jest.fn(() => 'error'),
}));

const mockedApi = api as unknown as { get: jest.Mock };

/** `n` applications, alternating status so the filter counts are predictable. */
function makeLawyers(n: number) {
  return Array.from({ length: n }).map((_, i) => ({
    user_id: i + 1,
    npub: `npub1test${String(i).padStart(3, '0')}`,
    approval_status: i % 3 === 0 ? 'pending' : 'approved',
    rejection_feedback: null,
    reviewed_at: null,
    full_name: `Lawyer ${i + 1}`,
    country: 'Philippines',
    lawyer_registry_website: 'example.test',
    classification_label: 'affidavit_compliant',
    classification_confidence: 1,
    created_at: '2026-06-16T00:00:00Z',
    account_created_at: '2026-06-16T00:00:00Z',
    last_login_at: null,
    submission_id: i + 1,
    submission_status: 'completed',
    profile_pic_url: null,
  }));
}

function renderList(lawyers: unknown[]) {
  mockedApi.get.mockImplementation((url: string) =>
    url.includes('lawyer_cleanup')
      ? Promise.resolve({ data: { enabled: false, updated_at: null, updated_by_user_id: null } })
      : Promise.resolve({ data: lawyers })
  );
  return render(
    <MemoryRouter>
      <PendingLawyersList />
    </MemoryRouter>
  );
}

/** The table body, excluding the `aria-hidden` placeholder filler rows. */
function realRowNames() {
  return screen
    .getAllByRole('row')
    .filter((r) => r.getAttribute('aria-hidden') !== 'true')
    .flatMap((r) => within(r).queryAllByText(/^Lawyer \d+$/).map((el) => el.textContent));
}

describe('PendingLawyersList pagination', () => {
  beforeEach(() => {
    mockedApi.get.mockReset();
    // jsdom reports 0px wide, so useMediaQuery('down md') would otherwise pick the mobile
    // card path and never render the paginated table at all.
    window.matchMedia = jest.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
      addListener: jest.fn(),
      removeListener: jest.fn(),
      dispatchEvent: jest.fn(),
    }));
  });

  it('shows at most six applications per page and reports the range', async () => {
    renderList(makeLawyers(15));

    expect(await screen.findByText('Lawyer 1')).toBeInTheDocument();
    expect(realRowNames()).toHaveLength(6);
    expect(screen.getByText('1–6 of 15')).toBeInTheDocument();
    expect(screen.queryByText('Lawyer 7')).not.toBeInTheDocument();
  });

  it('pads a short final page with placeholder rows so the panel height is stable', async () => {
    renderList(makeLawyers(15));
    await screen.findByText('Lawyer 1');

    fireEvent.click(screen.getByRole('button', { name: 'Page 3' }));

    await waitFor(() => expect(screen.getByText('13–15 of 15')).toBeInTheDocument());
    expect(realRowNames()).toHaveLength(3);
    // 3 real + 3 filler keeps every page the same height.
    expect(document.querySelectorAll('tbody tr[aria-hidden="true"]')).toHaveLength(3);
  });

  it('renders exactly six body rows on every page and filter', async () => {
    // The panel must not resize as you page through it. Row heights are pinned in CSS
    // (which jsdom will not compute), so the structural half of that guarantee is asserted
    // here: the body always holds PAGE_SIZE rows, real plus filler.
    renderList(makeLawyers(15));
    await screen.findByText('Lawyer 1');

    const bodyRowCount = () => document.querySelectorAll('tbody tr').length;

    expect(bodyRowCount()).toBe(6);

    for (const page of ['Page 2', 'Page 3']) {
      fireEvent.click(screen.getByRole('button', { name: page }));
      await waitFor(() => expect(bodyRowCount()).toBe(6));
    }

    fireEvent.click(screen.getByRole('button', { name: /Pending/ }));
    await waitFor(() => expect(bodyRowCount()).toBe(6));
  });

  it('returns to the first page when the filter changes', async () => {
    renderList(makeLawyers(15));
    await screen.findByText('Lawyer 1');

    fireEvent.click(screen.getByRole('button', { name: 'Page 3' }));
    await waitFor(() => expect(screen.getByText('13–15 of 15')).toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: /Pending/ }));

    // Without the reset this would still be on page 3 of a now-shorter list, showing nothing.
    await waitFor(() => expect(screen.getByText(/^1–/)).toBeInTheDocument());
  });

  it('renders no pager when everything fits on one page', async () => {
    renderList(makeLawyers(4));

    expect(await screen.findByText('Lawyer 1')).toBeInTheDocument();
    expect(screen.getByText('1–4 of 4')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Page 1' })).not.toBeInTheDocument();
  });

  it('labels an application with no name as a legacy record', async () => {
    const [first, ...rest] = makeLawyers(2);
    renderList([{ ...first, full_name: null, classification_label: null, submission_id: null }, ...rest]);

    expect(await screen.findByText('Unnamed legacy record')).toBeInTheDocument();
    expect(
      screen.getByText(/Legacy record — imported before AI screening/)
    ).toBeInTheDocument();
  });
});
