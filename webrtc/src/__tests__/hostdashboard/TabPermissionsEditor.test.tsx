import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import api from '../../components/Utils/apiClient';
import TabPermissionsEditor from '../../components/SuperAdmin/TabPermissions/TabPermissionsEditor';
import { CONFIGURABLE_TAB_KEYS } from '../../components/SuperAdmin/tabCatalog';
import { useTabPermissionState } from '../../components/States/TabPermissionStates';

jest.mock('../../components/Utils/apiClient', () => ({
  __esModule: true,
  default: { get: jest.fn(), put: jest.fn() },
  extractApiError: jest.fn(() => 'error'),
}));

jest.mock('../../components/Utils/AlertContext', () => ({
  __esModule: true,
  showAlert: jest.fn(),
}));

const mockedApi = api as unknown as { get: jest.Mock; put: jest.Mock };

/** A full matrix mirroring migration 045's post-tech_admin-removal defaults. */
function seedRows() {
  const roles = ['super_admin', 'paralegal'];
  const allTabs = [...CONFIGURABLE_TAB_KEYS, 'accounts', 'tab_permissions'];
  return roles.flatMap((role) =>
    allTabs.map((tab_key) => ({
      role,
      tab_key,
      enabled: role === 'super_admin',
      eligible: role === 'super_admin' || !['accounts', 'tab_permissions'].includes(tab_key),
    }))
  );
}

describe('TabPermissionsEditor', () => {
  beforeEach(() => {
    mockedApi.get.mockReset();
    mockedApi.put.mockReset();
    useTabPermissionState.getState().reset();
  });

  it('does not render a row for accounts or tab_permissions', async () => {
    mockedApi.get.mockResolvedValue({ data: seedRows() });

    render(<TabPermissionsEditor />);

    await screen.findByText('Lawyer Onboarding');
    // Scoped to the table body -- the page heading itself is literally "Tab Permissions",
    // which would otherwise collide with the (correctly absent) row label of the same name.
    const tableBody = within(screen.getByRole('table')).getAllByRole('row').slice(1); // drop header row
    const rowLabels = tableBody.map((row) => within(row).getAllByRole('cell')[0].textContent);
    expect(rowLabels).toHaveLength(CONFIGURABLE_TAB_KEYS.length);
    expect(rowLabels).not.toContain('Account Invites');
    expect(rowLabels).not.toContain('Tab Permissions');
  });

  it('renders friendly labels, not raw tab_key/role strings', async () => {
    mockedApi.get.mockResolvedValue({ data: seedRows() });

    render(<TabPermissionsEditor />);

    expect(await screen.findByText('Lawyer Onboarding')).toBeInTheDocument();
    expect(screen.getByText('Paralegal')).toBeInTheDocument();
    expect(screen.queryByText('lawyers')).not.toBeInTheDocument();
  });

  it('shows the Super Admin column as a fixed "Always" label with no checkbox', async () => {
    mockedApi.get.mockResolvedValue({ data: seedRows() });

    render(<TabPermissionsEditor />);

    await screen.findByText('Lawyer Onboarding');
    const alwaysLabels = screen.getAllByText('Always');
    expect(alwaysLabels.length).toBe(CONFIGURABLE_TAB_KEYS.length);
    // 5 checkboxes total: 5 configurable tabs x 1 configurable role (paralegal), zero for
    // super_admin -- Tech Admin was removed as a configurable role (issue #272 / AD-100).
    expect(screen.getAllByRole('checkbox')).toHaveLength(CONFIGURABLE_TAB_KEYS.length);
  });

  it('submits exactly the toggleable cells, none for super_admin, none for a dropped tab', async () => {
    mockedApi.get.mockResolvedValue({ data: seedRows() });
    mockedApi.put.mockResolvedValue({
      data: { status: 'ok', requested: CONFIGURABLE_TAB_KEYS.length, rows_affected: CONFIGURABLE_TAB_KEYS.length },
    });

    render(<TabPermissionsEditor />);
    await screen.findByText('Lawyer Onboarding');

    await userEvent.click(screen.getByRole('button', { name: /save/i }));

    await waitFor(() => expect(mockedApi.put).toHaveBeenCalledTimes(1));
    const [, body] = mockedApi.put.mock.calls[0];
    expect(body.updates).toHaveLength(CONFIGURABLE_TAB_KEYS.length);
    expect(body.updates.every((u: { role: string }) => u.role !== 'super_admin')).toBe(true);
    expect(
      body.updates.every((u: { tab_key: string }) => !['accounts', 'tab_permissions'].includes(u.tab_key))
    ).toBe(true);
  });

  it('re-fetches the matrix after a successful save', async () => {
    mockedApi.get.mockResolvedValue({ data: seedRows() });
    mockedApi.put.mockResolvedValue({
      data: { status: 'ok', requested: CONFIGURABLE_TAB_KEYS.length, rows_affected: CONFIGURABLE_TAB_KEYS.length },
    });

    render(<TabPermissionsEditor />);
    await screen.findByText('Lawyer Onboarding');
    expect(mockedApi.get).toHaveBeenCalledTimes(1);

    await userEvent.click(screen.getByRole('button', { name: /save/i }));

    // 1 (initial mount) + 1 (editor's own re-fetch of the full matrix) + 1 (the shared
    // sidebar/route store's /api/tab_permissions/me refresh, so the Host sees any change
    // reflected in their own sidebar without a page reload).
    await waitFor(() => expect(mockedApi.get).toHaveBeenCalledTimes(3));
  });

  it('renders a retry-able error instead of the table when the initial load fails', async () => {
    mockedApi.get.mockRejectedValue(new Error('boom'));

    render(<TabPermissionsEditor />);

    expect(await screen.findByText('error')).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /retry/i })).toBeInTheDocument();
  });
});
