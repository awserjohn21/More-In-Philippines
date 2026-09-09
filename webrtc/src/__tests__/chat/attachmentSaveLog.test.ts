import { isAttachmentSaved, markAttachmentSaved } from '../../components/Utils/attachmentSaveLog';

const NPUB_A = 'npub1aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const NPUB_B = 'npub1bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';

beforeEach(() => {
	localStorage.clear();
});

describe('attachmentSaveLog', () => {
	it('reports unsaved for a hash never marked', () => {
		expect(isAttachmentSaved(NPUB_A, 'sha-1')).toBe(false);
	});

	it('reports saved after marking, and persists across separate reads', () => {
		markAttachmentSaved(NPUB_A, 'sha-1');
		expect(isAttachmentSaved(NPUB_A, 'sha-1')).toBe(true);
	});

	it('keeps saved hashes scoped per npub', () => {
		markAttachmentSaved(NPUB_A, 'sha-1');
		expect(isAttachmentSaved(NPUB_B, 'sha-1')).toBe(false);
	});

	it('accumulates multiple hashes for the same account without clobbering earlier ones', () => {
		markAttachmentSaved(NPUB_A, 'sha-1');
		markAttachmentSaved(NPUB_A, 'sha-2');
		expect(isAttachmentSaved(NPUB_A, 'sha-1')).toBe(true);
		expect(isAttachmentSaved(NPUB_A, 'sha-2')).toBe(true);
	});

	it('is a no-op, not a throw, for an empty npub or hash', () => {
		expect(() => markAttachmentSaved('', 'sha-1')).not.toThrow();
		expect(() => markAttachmentSaved(NPUB_A, '')).not.toThrow();
		expect(isAttachmentSaved('', 'sha-1')).toBe(false);
		expect(isAttachmentSaved(NPUB_A, '')).toBe(false);
	});

	it('tolerates a corrupted localStorage value instead of throwing', () => {
		localStorage.setItem(`chat_saved_attachments::${NPUB_A}`, 'not valid json{{{');
		expect(isAttachmentSaved(NPUB_A, 'sha-1')).toBe(false);
	});
});
