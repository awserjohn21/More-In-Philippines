/** A report id from the address bar must be digits before it reaches the API path. */

import api from '../../components/Utils/apiClient';
import { fetchLostKeyReport, reinstateLostKeyReport } from '../../components/SuperAdmin/LostKeyReports/lostKeyReportsApi';

jest.mock('../../components/Utils/apiClient', () => ({
  __esModule: true,
  default: { get: jest.fn().mockResolvedValue({ data: {} }), post: jest.fn().mockResolvedValue({ data: {} }) },
}));
const mocked = api as unknown as { get: jest.Mock; post: jest.Mock };

describe('lost-key report paths', () => {
  it('uses numeric ids', async () => {
    await fetchLostKeyReport('42');
    expect(mocked.get).toHaveBeenCalledWith('/api/superadmin/lawyers/lost_key_reports/42');
  });

  it.each(['../../tickets', '1/../2', '%2e%2e', '', '1?x=2'])('refuses %p without calling the API', async (bad) => {
    mocked.get.mockClear();
    await expect(fetchLostKeyReport(bad)).rejects.toThrow('Invalid report id');
    expect(mocked.get).not.toHaveBeenCalled();
  });

  it('guards the actions too', async () => {
    mocked.post.mockClear();
    await expect(reinstateLostKeyReport(Number.NaN)).rejects.toThrow('Invalid report id');
    expect(mocked.post).not.toHaveBeenCalled();
  });
});
