import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import api from '../../components/Utils/apiClient';
import ProfileBadge from '../../components/ProfileSettings/components/ProfileBadge';

jest.mock('../../components/Utils/apiClient', () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn() },
  extractApiError: jest.fn(() => 'error'),
}));

jest.mock('../../components/Utils/AlertContext', () => ({
  __esModule: true,
  showAlert: jest.fn(),
}));

let role = 'super_admin';
jest.mock('../../components/Utils/AuthContext', () => ({
  __esModule: true,
  getActiveAuthContext: () => role,
}));

jest.mock('../../components/Utils/NostrUtilsMan', () => ({
  __esModule: true,
  publishProfileBadges: jest.fn(),
}));

const mockedApi = api as unknown as { get: jest.Mock };

function badge(badge_type: string, extra: Record<string, unknown> = {}) {
  return {
    badge_image: 'data:image/jpeg;base64,AAAA',
    badge_type,
    issued_at: '2026-10-21T00:00:00Z',
    badge_version: 2,
    nip58_award_event_id: null,
    nip58_badge_coordinate: null,
    ...extra,
  };
}

function serve(current: ReturnType<typeof badge>, history: { version: number; issued_at: string }[] = []) {
  mockedApi.get.mockImplementation((url: string) => {
    if (url === '/api/account/badge') return Promise.resolve({ data: current });
    if (url === '/api/account/badge/history') return Promise.resolve({ data: { items: history } });
    return Promise.reject(new Error(`unexpected ${url}`));
  });
}

describe('ProfileBadge on the Host dashboard (page layout)', () => {
  beforeEach(() => {
    mockedApi.get.mockReset();
    role = 'super_admin';
  });

  it('says what the badge is, and calls the Host "Host"', async () => {
    serve(badge('host'));
    render(<ProfileBadge layout="page" />);

    const panel = await screen.findByRole('region', { name: 'What this badge is' });
    expect(within(panel).getByText(/shows you are the Host of this deployment/)).toBeInTheDocument();
    expect(within(panel).getByText(/never published to Nostr/)).toBeInTheDocument();
    expect(screen.getByText('Host')).toBeInTheDocument();
    expect(screen.queryByText('Super Admin')).not.toBeInTheDocument();
  });

  it('words it for a paralegal too', async () => {
    role = 'paralegal';
    serve(badge('paralegal'));
    render(<ProfileBadge layout="page" />);

    const panel = await screen.findByRole('region', { name: 'What this badge is' });
    expect(within(panel).getByText(/shows you are a paralegal on this deployment/)).toBeInTheDocument();
  });

  it('confirms the file name after saving to the device', async () => {
    serve(badge('host'));
    render(<ProfileBadge layout="page" />);

    await userEvent.click(await screen.findByRole('button', { name: 'Save to device' }));

    expect(screen.getByText('Saved as moreinlaw-host-badge.jpg')).toBeInTheDocument();
  });

  it('lists earlier versions on request, marking the current one', async () => {
    serve(badge('host'), [
      { version: 2, issued_at: '2026-10-21T00:00:00Z' },
      { version: 1, issued_at: '2026-10-05T00:00:00Z' },
    ]);
    render(<ProfileBadge layout="page" />);
    await screen.findByRole('region', { name: 'What this badge is' });
    expect(mockedApi.get).not.toHaveBeenCalledWith('/api/account/badge/history');

    await userEvent.click(screen.getByRole('button', { name: /Earlier versions/ }));

    await waitFor(() => expect(mockedApi.get).toHaveBeenCalledWith('/api/account/badge/history'));
    const v2 = (await screen.findByText('Version 2')).closest('li') as HTMLElement;
    const v1 = screen.getByText('Version 1').closest('li') as HTMLElement;
    expect(within(v2).getByText('Current')).toBeInTheDocument();
    expect(within(v1).getByText('Replaced')).toBeInTheDocument();
  });
});

describe('ProfileBadge on the lawyer Profile page (card layout)', () => {
  beforeEach(() => {
    mockedApi.get.mockReset();
    role = 'lawyer';
  });

  it('keeps its own layout: no explainer panel, Nostr publish still offered', async () => {
    serve(badge('lawyer', { nip58_badge_coordinate: '30009:abc:certified-moreinlawyer' }));
    render(<ProfileBadge />);

    expect(await screen.findByRole('button', { name: 'Accept & Publish to Nostr' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'What this badge is' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Earlier versions/ })).not.toBeInTheDocument();
  });
});
