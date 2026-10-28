import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AttachmentBubble } from "../../components/Chat/AttachmentBubble";
import type { ChatAttachment } from "../../components/Utils/chatSocket";
import type { BlobStatus } from "../../components/Utils/attachmentArchive";

jest.mock("../../components/Utils/blossomBlob", () => {
	const actual = jest.requireActual("../../components/Utils/blossomBlob");
	return {
		...actual,
		fetchEncryptedBlob: jest.fn(),
		restoreAttachment: jest.fn(),
	};
});

jest.mock("../../components/Utils/AuthContext", () => ({
	// A real (throwaway) key: the chat signer decodes it.
	getNamespacedAccountInfo: jest.fn(() => ({
		nsec: jest.requireActual("nostr-tools").nip19.nsecEncode(new Uint8Array(32).fill(7)),
		npub: "npub1fake",
	})),
}));

import { BlossomHttpError, fetchEncryptedBlob, restoreAttachment } from "../../components/Utils/blossomBlob";

const mockFetch = fetchEncryptedBlob as jest.MockedFunction<typeof fetchEncryptedBlob>;
const mockRestore = restoreAttachment as jest.MockedFunction<typeof restoreAttachment>;

const IMAGE_ATTACHMENT: ChatAttachment = {
	url: "https://blossom.example/media/ciphertext-sha-image",
	mime: "image/png",
	filename: "photo.png",
	plaintextSha256: "plaintext-sha-image",
	imetaTagJson: '["imeta"]',
};

const FILE_ATTACHMENT: ChatAttachment = {
	url: "https://blossom.example/media/ciphertext-sha-file",
	mime: "application/pdf",
	filename: "contract.pdf",
	plaintextSha256: "plaintext-sha-file",
	originalSize: 1024,
	imetaTagJson: '["imeta"]',
};

const decryptAttachment = jest.fn(async () => new Uint8Array([1, 2, 3]));

/** MUI's Tooltip puts the `aria-label` on the `<span>` wrapper it clones (needed so the tooltip
 * still works around a `disabled` IconButton), not on the `<button>` itself -- so the button has
 * no accessible name of its own and `getByRole("button", {name})` can't find it. Resolve the
 * labelled wrapper, then the real button inside it. */
function getRestoreButton() {
	return within(screen.getByLabelText(/restore this attachment/i)).getByRole("button");
}

beforeEach(() => {
	jest.clearAllMocks();
	localStorage.clear();
});

describe("AttachmentBubble — withdrawn detection", () => {
	it("shows the Restore affordance and stops retrying immediately on ATTACHMENT_WITHDRAWN", async () => {
		mockFetch.mockRejectedValue(new BlossomHttpError("gone", 404, "ATTACHMENT_WITHDRAWN"));

		render(<AttachmentBubble attachment={IMAGE_ATTACHMENT} decryptAttachment={decryptAttachment} />);

		await screen.findByText("No longer available");
		expect(screen.getByLabelText(/restore this attachment/i)).toBeInTheDocument();
		// Pins the early `break` on ATTACHMENT_WITHDRAWN: retries must not burn the full 3-attempt
		// budget once the server has said explicitly that this isn't a transient failure.
		expect(mockFetch).toHaveBeenCalledTimes(1);
	});
});

describe("AttachmentBubble — generic fetch failure", () => {
	it("exhausts all retry attempts and shows a plain error, not a Restore button", async () => {
		jest.useFakeTimers({ advanceTimers: true });
		mockFetch.mockRejectedValue(new Error("network exploded"));

		render(<AttachmentBubble attachment={IMAGE_ATTACHMENT} decryptAttachment={decryptAttachment} />);

		await act(async () => {
			await jest.advanceTimersByTimeAsync(5000);
		});

		expect(mockFetch).toHaveBeenCalledTimes(3);
		expect(screen.getByText("network exploded")).toBeInTheDocument();
		expect(screen.queryByLabelText(/restore this attachment/i)).not.toBeInTheDocument();

		jest.useRealTimers();
	});
});

describe("AttachmentBubble — restore flow", () => {
	it("calls restoreAttachment with the ciphertext sha (not plaintextSha256) and refetches on success", async () => {
		mockFetch.mockRejectedValueOnce(new BlossomHttpError("gone", 404, "ATTACHMENT_WITHDRAWN"));
		mockRestore.mockResolvedValueOnce(undefined);
		mockFetch.mockResolvedValueOnce(new Uint8Array([9, 9, 9]));

		render(<AttachmentBubble attachment={IMAGE_ATTACHMENT} decryptAttachment={decryptAttachment} />);
		await screen.findByText("No longer available");

		await userEvent.click(getRestoreButton());

		await waitFor(() => expect(mockRestore).toHaveBeenCalledTimes(1));
		expect(mockRestore.mock.calls[0][0]).toBe("ciphertext-sha-image");
		expect(mockRestore.mock.calls[0][0]).not.toBe(IMAGE_ATTACHMENT.plaintextSha256);

		await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(2));
	});

	it("re-enables the button and shows an error when restore fails", async () => {
		mockFetch.mockRejectedValue(new BlossomHttpError("gone", 404, "ATTACHMENT_WITHDRAWN"));
		mockRestore.mockRejectedValueOnce(new Error("restore rejected"));

		render(<AttachmentBubble attachment={IMAGE_ATTACHMENT} decryptAttachment={decryptAttachment} />);
		await screen.findByText("No longer available");

		await userEvent.click(getRestoreButton());

		await screen.findByText("restore rejected");
		expect(getRestoreButton()).not.toBeDisabled();
	});
});

describe("AttachmentBubble — 'Not saved' regression (non-media attachments)", () => {
	it("shows 'Not saved' for a document before any download attempt", () => {
		render(<AttachmentBubble attachment={FILE_ATTACHMENT} decryptAttachment={decryptAttachment} />);
		// This is the whole point of the fix: state is "idle" (never fetched) for a document
		// until Download is clicked, so the nudge must not be gated on state === "ready".
		expect(screen.getByText("Not saved")).toBeInTheDocument();
	});

	it("hides 'Not saved' once the file has actually been downloaded", async () => {
		mockFetch.mockResolvedValue(new Uint8Array([1, 2, 3]));
		// jsdom has no real anchor-click download; stub what triggerDownload touches.
		const clickSpy = jest.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
		URL.createObjectURL = jest.fn(() => "blob:fake");
		URL.revokeObjectURL = jest.fn();

		render(<AttachmentBubble attachment={FILE_ATTACHMENT} decryptAttachment={decryptAttachment} />);
		await userEvent.click(screen.getByRole("button", { name: /download/i }));

		await waitFor(() => expect(screen.queryByText("Not saved")).not.toBeInTheDocument());
		clickSpy.mockRestore();
	});
});

describe("AttachmentBubble — expiry chip", () => {
	const statusFor = (withdrawsInDays: number): BlobStatus => ({
		sha256: "ciphertext-sha-image",
		size_bytes: 100,
		uploaded_at: "2026-08-20T00:00:00.000Z",
		last_accessed_at: "2026-08-20T00:00:00.000Z",
		withdrawn_at: null,
		withdraws_at: new Date(new Date("2026-08-27T00:00:00.000Z").getTime() + withdrawsInDays * 86_400_000).toISOString(),
		erases_at: null,
	});

	it("renders the expiry chip when the attachment is within 3 days of withdrawal (media)", async () => {
		mockFetch.mockResolvedValue(new Uint8Array([1, 2, 3]));
		render(
			<AttachmentBubble
				attachment={IMAGE_ATTACHMENT}
				decryptAttachment={decryptAttachment}
				status={statusFor(2)}
				serverNow="2026-08-27T00:00:00.000Z"
			/>,
		);
		await screen.findByText(/expires in 2d/i);
	});

	it("does not render the expiry chip at 10 days out (media)", async () => {
		mockFetch.mockResolvedValue(new Uint8Array([1, 2, 3]));
		render(
			<AttachmentBubble
				attachment={IMAGE_ATTACHMENT}
				decryptAttachment={decryptAttachment}
				status={statusFor(10)}
				serverNow="2026-08-27T00:00:00.000Z"
			/>,
		);
		await waitFor(() => expect(mockFetch).toHaveBeenCalled());
		expect(screen.queryByText(/expires in/i)).not.toBeInTheDocument();
	});

	it("renders the expiry chip within 3 days out (document)", () => {
		const status: BlobStatus = { ...statusFor(1), sha256: "ciphertext-sha-file" };
		render(
			<AttachmentBubble
				attachment={FILE_ATTACHMENT}
				decryptAttachment={decryptAttachment}
				status={status}
				serverNow="2026-08-27T00:00:00.000Z"
			/>,
		);
		expect(screen.getByText(/expires in 1d/i)).toBeInTheDocument();
	});

	it("does not render the expiry chip at 10 days out (document)", () => {
		const status: BlobStatus = { ...statusFor(10), sha256: "ciphertext-sha-file" };
		render(
			<AttachmentBubble
				attachment={FILE_ATTACHMENT}
				decryptAttachment={decryptAttachment}
				status={status}
				serverNow="2026-08-27T00:00:00.000Z"
			/>,
		);
		expect(screen.queryByText(/expires in/i)).not.toBeInTheDocument();
	});
});
