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

const HOST_ONLY = ['accounts', 'tab_permissions', 'branding'];

/** A full matrix: the Host on everything, paralegals on nothing yet. */
function seedRows() {
  const roles = ['super_admin', 'paralegal'];
  const allTabs = [...CONFIGURABLE_TAB_KEYS, ...HOST_ONLY];
  return roles.flatMap((role) =>
    allTabs.map((tab_key) => ({
      role,
      tab_key,
      enabled: role === 'super_admin',
      eligible: role === 'super_admin' || !HOST_ONLY.includes(tab_key),
    }))
  );
}

const savedOk = { data: { status: 'ok', requested: CONFIGURABLE_TAB_KEYS.length, rows_affected: CONFIGURABLE_TAB_KEYS.length } };

async function renderEditor() {
  mockedApi.get.mockResolvedValue({ data: seedRows() });
  render(<TabPermissionsEditor />);
  await screen.findByRole('switch', { name: 'Lawyer Onboarding for paralegals' });
}

describe('TabPermissionsEditor', () => {
  beforeEach(() => {
    mockedApi.get.mockReset();
    mockedApi.put.mockReset();
    useTabPermissionState.getState().reset();
  });

  it('lists each tab a paralegal can be given once, saying what it allows', async () => {
    await renderEditor();

    expect(screen.getAllByRole('switch')).toHaveLength(CONFIGURABLE_TAB_KEYS.length);
    expect(screen.getByText('Review lawyer applications and approve or reject them.')).toBeInTheDocument();
    expect(screen.getByText('Read the audit trail: sign-ins, invites, permission changes.')).toBeInTheDocument();
    // The Host column is a fixed pill per row, never a switch.
    expect(screen.getAllByText('Always')).toHaveLength(CONFIGURABLE_TAB_KEYS.length);
    expect(screen.queryByText('lawyers')).not.toBeInTheDocument();
  });

  it('lists the Host-only tabs, locked and without a switch', async () => {
    await renderEditor();

    const hostOnly = screen.getByRole('region', { name: 'Host only' });
    for (const label of ['Accounts', 'Tab Permissions', 'Branding']) {
      expect(within(hostOnly).getByText(label)).toBeInTheDocument();
    }
    expect(within(hostOnly).queryByText('GitHub Integration')).not.toBeInTheDocument();
    expect(within(hostOnly).queryAllByRole('switch')).toHaveLength(0);
  });

  it('shows the save bar only while something is unsaved', async () => {
    await renderEditor();
    expect(screen.queryByRole('button', { name: 'Save changes' })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('switch', { name: 'Server Logs for paralegals' }));
    expect(screen.getByText('1 unsaved change')).toBeInTheDocument();
    expect(screen.getByText('Unsaved')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('switch', { name: 'Server Logs for paralegals' }));
    expect(screen.queryByText('1 unsaved change')).not.toBeInTheDocument();
    expect(screen.queryByText('Unsaved')).not.toBeInTheDocument();
  });

  it('puts every switch back on Discard', async () => {
    await renderEditor();
    const logs = screen.getByRole('switch', { name: 'Server Logs for paralegals' });
    await userEvent.click(logs);
    await userEvent.click(screen.getByRole('switch', { name: 'My Badge for paralegals' }));
    expect(screen.getByText('2 unsaved changes')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Discard' }));

    expect(logs).not.toBeChecked();
    expect(screen.queryByText('2 unsaved changes')).not.toBeInTheDocument();
  });

  it('previews the sidebar a paralegal would get', async () => {
    await renderEditor();
    const preview = screen.getByRole('region', { name: 'What a paralegal sees' });
    expect(within(preview).getByText(/empty dashboard/)).toBeInTheDocument();

    await userEvent.click(screen.getByRole('switch', { name: 'Lawyer Onboarding for paralegals' }));

    expect(within(preview).getByText('Lawyer Onboarding')).toBeInTheDocument();
    expect(within(preview).queryByText(/empty dashboard/)).not.toBeInTheDocument();
  });

  it('submits exactly the switchable cells, none for the Host and none for a Host-only tab', async () => {
    mockedApi.put.mockResolvedValue(savedOk);
    await renderEditor();
    await userEvent.click(screen.getByRole('switch', { name: 'Server Logs for paralegals' }));

    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(mockedApi.put).toHaveBeenCalledTimes(1));
    const [, body] = mockedApi.put.mock.calls[0];
    expect(body.updates).toHaveLength(CONFIGURABLE_TAB_KEYS.length);
    expect(body.updates.every((u: { role: string }) => u.role === 'paralegal')).toBe(true);
    expect(body.updates.some((u: { tab_key: string }) => HOST_ONLY.includes(u.tab_key))).toBe(false);
    expect(body.updates).toContainEqual({ role: 'paralegal', tab_key: 'logs', enabled: true });
  });

  it('reloads the matrix and the sidebar after saving, and says when paralegals get it', async () => {
    mockedApi.put.mockResolvedValue(savedOk);
    await renderEditor();
    expect(mockedApi.get).toHaveBeenCalledTimes(1);
    await userEvent.click(screen.getByRole('switch', { name: 'Server Logs for paralegals' }));

    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    // 1 (mount) + 1 (the editor's own re-fetch) + 1 (the shared sidebar store's
    // /api/tab_permissions/me refresh, so the Host's own sidebar follows without a reload).
    await waitFor(() => expect(mockedApi.get).toHaveBeenCalledTimes(3));
    expect(await screen.findByText(/Paralegals get the change the next time they open the dashboard/)).toBeInTheDocument();
  });

  it('renders a retry-able error instead of the list when the first load fails', async () => {
    mockedApi.get.mockRejectedValue(new Error('boom'));

    render(<TabPermissionsEditor />);

    expect(await screen.findByText('error')).toBeInTheDocument();
    expect(screen.queryAllByRole('switch')).toHaveLength(0);
    expect(screen.getByRole('button', { name: /retry/i })).toBeInTheDocument();
  });
});
