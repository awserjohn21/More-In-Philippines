// Checks that "Mark all as read" reports the number of notifications the server cleared.
// A bell badge that does not clear, or a wrong count, would come from the shape of this
// reply not matching what the server sends.

import api from '../../components/Utils/apiClient';
import { markAllNotificationsRead } from '../../components/Utils/notificationsApi';

jest.mock('../../components/Utils/apiClient', () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn() },
}));

const mockedApi = api as unknown as { post: jest.Mock };

describe('markAllNotificationsRead', () => {
  it('returns the count the server reports', async () => {
    mockedApi.post.mockResolvedValueOnce({ data: { count: 3 } });

    await expect(markAllNotificationsRead()).resolves.toBe(3);
    expect(mockedApi.post).toHaveBeenCalledWith('/api/notifications/read_all');
  });
});
