import api from './apiClient';

export type NotificationType = 'probono_approved' | 'payment_verified';

export interface NotificationItem {
  id: number;
  notif_type: NotificationType;
  title: string;
  body: string | null;
  reference_id: number | null;
  created_at: string;
  read_at: string | null;
}

/** Lists the caller's own notifications, most recent first. */
export async function fetchNotifications(limit = 20, offset = 0): Promise<NotificationItem[]> {
  const response = await api.get<NotificationItem[]>('/api/notifications', {
    params: { limit, offset },
  });
  return response.data;
}

/** Fetches the caller's unread notification count, for the bell badge. */
export async function fetchUnreadCount(): Promise<number> {
  const response = await api.get<{ count: number }>('/api/notifications/unread_count');
  return response.data.count;
}

/** Marks one of the caller's own notifications as read. Idempotent. */
export async function markNotificationRead(id: number): Promise<void> {
  await api.post(`/api/notifications/${id}/read`);
}
