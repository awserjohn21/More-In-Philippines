import { buildArchiveRows, daysUntil, type ConversationAttachmentsResponse } from '../../components/Utils/attachmentArchive';
import type { ChatAttachment, ChatMessage } from '../../components/Utils/chatSocket';

const SERVER_NOW = '2026-08-27T12:00:00.000Z';
const WITHDRAWAL_SECS = 7 * 24 * 3600;
const ERASURE_SECS = 182 * 24 * 3600;

function makeAttachment(sha: string, overrides: Partial<ChatAttachment> = {}): ChatAttachment {
	return {
		url: `https://blossom.example/media/${sha}`,
		mime: 'application/pdf',
		filename: `${sha}.pdf`,
		plaintextSha256: `plaintext-${sha}`,
		imetaTagJson: '["imeta"]',
		...overrides,
	};
}

function makeMessage(id: string, createdAt: string, attachments: ChatAttachment[]): ChatMessage {
	return {
		id,
		conversation_id: 1,
		sender_user_id: 100,
		body: '',
		created_at: createdAt,
		attachments,
	};
}

function makeStatus(
	blobs: ConversationAttachmentsResponse['blobs'],
	overrides: Partial<ConversationAttachmentsResponse> = {},
): ConversationAttachmentsResponse {
	return {
		conversation_id: 1,
		server_now: SERVER_NOW,
		withdrawal_after_secs: WITHDRAWAL_SECS,
		erasure_after_secs: ERASURE_SECS,
		blobs,
		...overrides,
	};
}

function isoOffset(baseIso: string, secondsOffset: number): string {
	return new Date(new Date(baseIso).getTime() + secondsOffset * 1000).toISOString();
}

describe('daysUntil', () => {
	it('rounds up to whole days against the server clock', () => {
		expect(daysUntil(isoOffset(SERVER_NOW, 3600), SERVER_NOW)).toBe(1); // 1 hour away -> rounds up to 1 day
		expect(daysUntil(isoOffset(SERVER_NOW, 2 * 24 * 3600), SERVER_NOW)).toBe(2);
		expect(daysUntil(SERVER_NOW, SERVER_NOW)).toBe(0);
	});
});

describe('buildArchiveRows', () => {
	it('marks a live blob as available with a correct expiresInDays', () => {
		const att = makeAttachment('sha-available');
		const messages = [makeMessage('1', isoOffset(SERVER_NOW, -3600), [att])];
		const status = makeStatus([
			{
				sha256: 'sha-available',
				size_bytes: 100,
				uploaded_at: isoOffset(SERVER_NOW, -3600),
				last_accessed_at: isoOffset(SERVER_NOW, -3600),
				withdrawn_at: null,
				withdraws_at: isoOffset(SERVER_NOW, 2 * 24 * 3600),
				erases_at: null,
			},
		]);

		const rows = buildArchiveRows(messages, status, null);
		expect(rows).toHaveLength(1);
		expect(rows[0].state).toBe('available');
		expect(rows[0].expiresInDays).toBe(2);
		expect(rows[0].restorableUntil).toBeUndefined();
	});

	it('marks a withdrawn blob as withdrawn, with restorableUntil = erases_at', () => {
		const att = makeAttachment('sha-withdrawn');
		const messages = [makeMessage('1', isoOffset(SERVER_NOW, -10 * 24 * 3600), [att])];
		const erasesAt = isoOffset(SERVER_NOW, 160 * 24 * 3600);
		const status = makeStatus([
			{
				sha256: 'sha-withdrawn',
				size_bytes: 100,
				uploaded_at: isoOffset(SERVER_NOW, -10 * 24 * 3600),
				last_accessed_at: isoOffset(SERVER_NOW, -10 * 24 * 3600),
				withdrawn_at: isoOffset(SERVER_NOW, -3 * 24 * 3600),
				withdraws_at: null,
				erases_at: erasesAt,
			},
		]);

		const rows = buildArchiveRows(messages, status, null);
		expect(rows[0].state).toBe('withdrawn');
		expect(rows[0].restorableUntil).toBe(erasesAt);
		expect(rows[0].expiresInDays).toBeUndefined();
	});

	it('marks a missing row as erased only once withdrawal + erasure time has fully passed', () => {
		const att = makeAttachment('sha-gone');
		const totalSecs = WITHDRAWAL_SECS + ERASURE_SECS;
		const messages = [makeMessage('1', isoOffset(SERVER_NOW, -(totalSecs + 3600)), [att])];
		const status = makeStatus([]); // sha absent -- row was deleted at erasure

		const rows = buildArchiveRows(messages, status, null);
		expect(rows[0].state).toBe('erased');
	});

	it('does NOT mark a missing row as erased when the message is only 30 seconds old (mirror-window case)', () => {
		const att = makeAttachment('sha-mirroring');
		const messages = [makeMessage('1', isoOffset(SERVER_NOW, -30), [att])];
		const status = makeStatus([]); // M8 mirror hasn't landed in the blobs table yet

		const rows = buildArchiveRows(messages, status, null);
		expect(rows[0].state).toBe('unavailable');
	});

	it('does NOT mark a missing row as erased when only the withdrawal window has passed, not the erasure hold', () => {
		const att = makeAttachment('sha-8days');
		const messages = [makeMessage('1', isoOffset(SERVER_NOW, -8 * 24 * 3600), [att])];
		const status = makeStatus([]);

		const rows = buildArchiveRows(messages, status, null);
		expect(rows[0].state).toBe('unavailable');
	});

	it('deduplicates the same ciphertext sha across two messages, keeping the earliest', () => {
		const att = makeAttachment('sha-dup');
		const earlier = isoOffset(SERVER_NOW, -2 * 3600);
		const later = isoOffset(SERVER_NOW, -1 * 3600);
		const messages = [makeMessage('1', earlier, [att]), makeMessage('2', later, [att])];
		const status = makeStatus([
			{
				sha256: 'sha-dup',
				size_bytes: 100,
				uploaded_at: earlier,
				last_accessed_at: earlier,
				withdrawn_at: null,
				withdraws_at: isoOffset(SERVER_NOW, 5 * 24 * 3600),
				erases_at: null,
			},
		]);

		const rows = buildArchiveRows(messages, status, null);
		expect(rows).toHaveLength(1);
		expect(rows[0].messageCreatedAt).toBe(earlier);
	});

	it('treats every row as unavailable, none erased, when the status fetch itself failed', () => {
		const messages = [
			makeMessage('1', isoOffset(SERVER_NOW, -400 * 24 * 3600), [makeAttachment('sha-old')]),
			makeMessage('2', isoOffset(SERVER_NOW, -60), [makeAttachment('sha-new')]),
		];

		const rows = buildArchiveRows(messages, null, null);
		expect(rows.every((r) => r.state === 'unavailable')).toBe(true);
		expect(rows.some((r) => r.state === 'erased')).toBe(false);
	});

	it('derives sentByMe from resolvedPeerId, matching the containers\' own isMe comparison', () => {
		const messages = [makeMessage('1', SERVER_NOW, [makeAttachment('sha-a')])];
		// sender_user_id (100) !== resolvedPeerId (999) -> sent by me
		const rowsMine = buildArchiveRows(messages, makeStatus([]), 999);
		expect(rowsMine[0].sentByMe).toBe(true);
		// sender_user_id (100) === resolvedPeerId (100) -> sent by the peer
		const rowsTheirs = buildArchiveRows(messages, makeStatus([]), 100);
		expect(rowsTheirs[0].sentByMe).toBe(false);
	});
});
