import { serverChatSummary } from '../../components/Chat/serverChatSummary';

const row = {
  peer_user_id: 2,
  last_message_at: '2026-10-20T06:32:00Z',
  last_message_body: 'Greetings! I approved your pro bono request.',
  last_message_sender_user_id: 2,
  unread_count: 1,
};

describe('serverChatSummary', () => {
  it.each(['mls', 'nostr'] as const)(
    'ignores the server table in %s mode, where it never holds the conversation itself',
    (transport) => {
      expect(serverChatSummary(row, transport)).toEqual({
        lastMessageAt: null,
        lastBody: null,
        lastMessageIsMine: false,
        unread: 0,
      });
    },
  );

  it('uses the server table in websocket mode, where it is the conversation', () => {
    expect(serverChatSummary(row, 'websocket')).toEqual({
      lastMessageAt: '2026-10-20T06:32:00Z',
      lastBody: 'Greetings! I approved your pro bono request.',
      lastMessageIsMine: false,
      unread: 1,
    });
  });

  it('marks a message as mine when someone other than the peer sent it', () => {
    expect(serverChatSummary({ ...row, last_message_sender_user_id: 9 }, 'websocket').lastMessageIsMine).toBe(true);
  });
});
