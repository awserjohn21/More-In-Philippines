import {
	resolveAttachmentType,
	isOfficeExtension,
	formatBytes,
	MAX_BYTES_DEFAULT,
	MAX_BYTES_VIDEO,
} from '../../components/Utils/attachmentPolicy';

const ZIP_MAGIC = [0x50, 0x4b, 0x03, 0x04];
const OLE2_MAGIC = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];

const bytesOf = (signature: number[], totalLength = signature.length + 16) => {
	const bytes = new Uint8Array(totalLength);
	bytes.set(signature, 0);
	return bytes;
};

describe('resolveAttachmentType (AD-101 M7 negative-case coverage)', () => {
	it('accepts a real .docx (ZIP container magic bytes)', () => {
		const result = resolveAttachmentType('contract.docx', bytesOf(ZIP_MAGIC));
		expect(result.ok).toBe(true);
	});

	it('rejects a file renamed to .docx whose bytes are not a ZIP container', () => {
		const notAZip = new TextEncoder().encode('just some plain text, not a real docx');
		const result = resolveAttachmentType('contract.docx', notAZip);
		expect(result.ok).toBe(false);
		if (!result.ok) {
			expect(result.reason).toMatch(/docx/i);
		}
	});

	it('accepts a real legacy .xls (OLE2 container magic bytes)', () => {
		const result = resolveAttachmentType('ledger.xls', bytesOf(OLE2_MAGIC));
		expect(result.ok).toBe(true);
	});

	it('rejects a .xls whose bytes are actually a ZIP container (wrong legacy format)', () => {
		const result = resolveAttachmentType('ledger.xls', bytesOf(ZIP_MAGIC));
		expect(result.ok).toBe(false);
	});

	it('accepts xlsx/pptx/odt with ZIP magic bytes too (same escape-hatch family as docx)', () => {
		for (const ext of ['xlsx', 'pptx', 'odt']) {
			const result = resolveAttachmentType(`file.${ext}`, bytesOf(ZIP_MAGIC));
			expect(result.ok).toBe(true);
		}
	});

	it('rejects an unsupported extension outright', () => {
		const result = resolveAttachmentType('script.exe', bytesOf(ZIP_MAGIC));
		expect(result.ok).toBe(false);
	});

	it('accepts real-typed files (jpeg/png/pdf/txt/mp4) without magic-byte sniffing', () => {
		for (const ext of ['jpg', 'jpeg', 'png', 'pdf', 'txt', 'mp4']) {
			const result = resolveAttachmentType(`file.${ext}`, new Uint8Array([1, 2, 3]));
			expect(result.ok).toBe(true);
		}
	});

	it('rejects a plaintext file over the default 25 MB cap', () => {
		const oversized = new Uint8Array(MAX_BYTES_DEFAULT + 1);
		const result = resolveAttachmentType('big.txt', oversized);
		expect(result.ok).toBe(false);
	});

	it('gives mp4 the 50 MB tier instead of the 25 MB default', () => {
		const overDefaultButUnderVideoCap = new Uint8Array(MAX_BYTES_DEFAULT + 1);
		const result = resolveAttachmentType('clip.mp4', overDefaultButUnderVideoCap);
		expect(result.ok).toBe(true);
		if (result.ok) {
			expect(result.maxBytes).toBe(MAX_BYTES_VIDEO);
		}
	});

	it('rejects mp4 over its own 50 MB cap', () => {
		const oversizedVideo = new Uint8Array(MAX_BYTES_VIDEO + 1);
		const result = resolveAttachmentType('clip.mp4', oversizedVideo);
		expect(result.ok).toBe(false);
	});
});

describe('isOfficeExtension', () => {
	it('is true only for the Office/OpenDocument escape-hatch extensions', () => {
		for (const ext of ['docx', 'xlsx', 'xls', 'pptx', 'odt']) {
			expect(isOfficeExtension(`file.${ext}`)).toBe(true);
		}
		for (const ext of ['jpg', 'png', 'pdf', 'txt', 'mp4']) {
			expect(isOfficeExtension(`file.${ext}`)).toBe(false);
		}
	});
});

describe('formatBytes', () => {
	it('formats bytes, KB and MB at sensible thresholds', () => {
		expect(formatBytes(500)).toBe('500 B');
		expect(formatBytes(2048)).toBe('2.0 KB');
		expect(formatBytes(5 * 1024 * 1024)).toBe('5.0 MB');
	});
});