import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import api from '../../components/Utils/apiClient';
import OrganizationListPicker from '../../components/SuperAdmin/Branding/OrganizationListPicker';

const mockQuerySync = jest.fn();
jest.mock('nostr-tools', () => ({
  SimplePool: jest.fn().mockImplementation(() => ({
    querySync: (...a: unknown[]) => mockQuerySync(...a),
    close: jest.fn(),
  })),
}));
jest.mock('../../components/Utils/apiClient', () => ({
  __esModule: true,
  default: { get: jest.fn(), put: jest.fn() },
  extractApiError: jest.fn(() => 'server said no'),
}));
jest.mock('../../components/Utils/AlertContext', () => ({ showAlert: jest.fn() }));

const mockedApi = api as unknown as { get: jest.Mock; put: jest.Mock };
const MAINT = 'a'.repeat(64);
const ev = (slug: string, name: string) => ({
  kind: 30778, pubkey: MAINT, created_at: 1, tags: [['d', slug]], content: JSON.stringify({ name, url: 'https://x.test' }),
});
const info = (over = {}) => ({
  maintainer_pubkey: MAINT, host_pubkey: 'b'.repeat(64), relays: ['wss://r.test'],
  entry_kind: 30778, list_kind: 30779, list_d: 'organizations', listed: [`30778:${MAINT}:one`], own: null, ...over,
});

beforeEach(() => jest.clearAllMocks());

describe('OrganizationListPicker', () => {
  it('says listing is not configured when the server has no pubkeys', async () => {
    mockedApi.get.mockResolvedValue({ data: info({ maintainer_pubkey: null, host_pubkey: null }) });
    render(<OrganizationListPicker />);
    expect(await screen.findByText(/isn't configured on this server/)).toBeInTheDocument();
  });

  it('pre-checks the listed org, reorders and saves coordinates in order', async () => {
    mockedApi.get.mockResolvedValue({ data: info() });
    mockQuerySync.mockResolvedValue([ev('one', 'Org One'), ev('two', 'Org Two')]);
    mockedApi.put.mockResolvedValue({ data: { listed: [] } });
    render(<OrganizationListPicker />);
    expect(await screen.findByLabelText('List Org One')).toBeChecked();
    fireEvent.click(screen.getByLabelText('List Org Two'));
    fireEvent.click(screen.getByRole('button', { name: 'Move Org Two up' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save list' }));
    await waitFor(() => expect(mockedApi.put).toHaveBeenCalled());
    expect(mockedApi.put.mock.calls[0][1]).toEqual({ listed: [`30778:${MAINT}:two`, `30778:${MAINT}:one`] });
  });

  it('shows the server error when saving fails', async () => {
    mockedApi.get.mockResolvedValue({ data: info() });
    mockQuerySync.mockResolvedValue([ev('one', 'Org One')]);
    mockedApi.put.mockRejectedValue(new Error('x'));
    render(<OrganizationListPicker />);
    fireEvent.click(await screen.findByRole('button', { name: 'Save list' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('server said no');
  });
});
