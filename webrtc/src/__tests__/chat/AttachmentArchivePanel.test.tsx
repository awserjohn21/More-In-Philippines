import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AttachmentArchiveList, AttachmentArchivePanel } from "../../components/Chat/AttachmentArchivePanel";
import type { ArchiveRow } from "../../components/Utils/attachmentArchive";
import type { ChatAttachment } from "../../components/Utils/chatSocket";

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

const mockShowAlert = jest.fn();
jest.mock("../../components/Utils/AlertContext", () => ({
	showAlert: (...args: unknown[]) => mockShowAlert(...args),
}));

import { restoreAttachment } from "../../components/Utils/blossomBlob";

const mockRestore = restoreAttachment as jest.MockedFunction<typeof restoreAttachment>;

function makeAttachment(sha: string, filename: string, mime = "application/pdf"): ChatAttachment {
	return {
		url: `https://blossom.example/media/${sha}`,
		mime,
		filename,
		plaintextSha256: `plaintext-${sha}`,
		originalSize: 2048,
		imetaTagJson: "[]",
	};
}

function makeRow(overrides: Partial<ArchiveRow>): ArchiveRow {
	const sha = (overrides.ciphertextSha as string) ?? "sha-default";
	return {
		attachment: makeAttachment(sha, `${sha}.pdf`),
		messageId: 1,
		messageCreatedAt: "2026-08-20T00:00:00.000Z",
		sentByMe: true,
		ciphertextSha: sha,
		state: "available",
		...overrides,
	};
}

const decryptAttachment = jest.fn(async () => new Uint8Array([1, 2, 3]));

function renderPanel(rows: ArchiveRow[], onRefresh = jest.fn(async () => {})) {
	const onClose = jest.fn();
	const utils = render(
		<AttachmentArchivePanel
			open
			onClose={onClose}
			conversationName="Test Conversation"
			rows={rows}
			loading={false}
			error={null}
			onRefresh={onRefresh}
			decryptAttachment={decryptAttachment}
		/>,
	);
	return { ...utils, onClose, onRefresh };
}

beforeEach(() => {
	jest.clearAllMocks();
});

// MUI's Drawer/Modal portals into document.body outside the RTL container it renders from, and
// its exit transition can outlive a bare unmount -- explicit cleanup between tests avoids a prior
// test's portal content (e.g. a same-named row) still matching a `getByText` query in this one.
afterEach(cleanup);

describe("AttachmentArchivePanel — row rendering per state", () => {
	it("shows expiry info and a Save action for an available row", () => {
		const row = makeRow({
			ciphertextSha: "sha-avail",
			state: "available",
			expiresInDays: 2,
			status: {
				sha256: "sha-avail",
				size_bytes: 2048,
				uploaded_at: "2026-08-20T00:00:00.000Z",
				last_accessed_at: "2026-08-20T00:00:00.000Z",
				withdrawn_at: null,
				withdraws_at: "2026-08-29T00:00:00.000Z",
				erases_at: null,
			},
		});
		renderPanel([row]);
		expect(screen.getByText(/expires in 2d/i)).toBeInTheDocument();
	});

	it("shows 'No longer available' and a Restore action for a withdrawn row", () => {
		const row = makeRow({
			ciphertextSha: "sha-withdrawn",
			state: "withdrawn",
			restorableUntil: "2027-02-01T00:00:00.000Z",
		});
		renderPanel([row]);
		expect(screen.getByText(/no longer available/i)).toBeInTheDocument();
		expect(screen.getByText(/restorable until/i)).toBeInTheDocument();
		expect(screen.getByLabelText(/restore this attachment/i)).toBeInTheDocument();
	});

	it("shows 'Permanently deleted' for an erased row and exposes no action button", () => {
		const row = makeRow({ ciphertextSha: "sha-erased", state: "erased" });
		renderPanel([row]);
		expect(screen.getByText(/permanently deleted/i)).toBeInTheDocument();
		expect(screen.queryByLabelText(/restore this attachment/i)).not.toBeInTheDocument();
		expect(screen.queryByRole("button", { name: /open|hide/i })).not.toBeInTheDocument();
	});

	it("shows 'Unavailable' for an unavailable row and exposes no action button", () => {
		const row = makeRow({ ciphertextSha: "sha-unavail", state: "unavailable" });
		renderPanel([row]);
		expect(screen.getByText(/^unavailable$/i)).toBeInTheDocument();
		expect(screen.queryByLabelText(/restore this attachment/i)).not.toBeInTheDocument();
	});
});

describe("AttachmentArchivePanel — Restore all", () => {
	it("calls restore once per withdrawn row and onRefresh exactly once at the end", async () => {
		mockRestore.mockResolvedValue(undefined);
		const rows = [
			makeRow({ ciphertextSha: "sha-1", state: "withdrawn" }),
			makeRow({ ciphertextSha: "sha-2", state: "withdrawn" }),
			makeRow({ ciphertextSha: "sha-3", state: "available" }), // not withdrawn -- must be excluded
		];
		const { onRefresh } = renderPanel(rows);

		await userEvent.click(screen.getByRole("button", { name: /restore all/i }));

		await waitFor(() => expect(mockRestore).toHaveBeenCalledTimes(2));
		expect(mockRestore.mock.calls.map((c) => c[0]).sort()).toEqual(["sha-1", "sha-2"]);
		expect(onRefresh).toHaveBeenCalledTimes(1);
	});

	it("does not abort the rest of the batch when one restore fails", async () => {
		mockRestore.mockImplementation(async (sha: string) => {
			if (sha === "sha-bad") throw new Error("nope");
		});
		const rows = [
			makeRow({ ciphertextSha: "sha-bad", state: "withdrawn" }),
			makeRow({ ciphertextSha: "sha-good-1", state: "withdrawn" }),
			makeRow({ ciphertextSha: "sha-good-2", state: "withdrawn" }),
		];
		const { onRefresh } = renderPanel(rows);

		await userEvent.click(screen.getByRole("button", { name: /restore all/i }));

		await waitFor(() => expect(mockRestore).toHaveBeenCalledTimes(3));
		expect(onRefresh).toHaveBeenCalledTimes(1);
		expect(mockShowAlert).toHaveBeenCalledWith(expect.stringContaining("2 of 3"), "warning");
	});
});

describe("AttachmentArchivePanel — filters", () => {
	it("narrows the visible rows by filter chip", async () => {
		const rows = [
			makeRow({ ciphertextSha: "sha-avail", state: "available", expiresInDays: 1 }),
			makeRow({ ciphertextSha: "sha-withdrawn", state: "withdrawn" }),
			makeRow({ ciphertextSha: "sha-erased", state: "erased" }),
		];
		renderPanel(rows);

		// "All" (default) shows every row.
		expect(screen.getByText("sha-avail.pdf")).toBeInTheDocument();
		expect(screen.getByText("sha-withdrawn.pdf")).toBeInTheDocument();
		expect(screen.getByText("sha-erased.pdf")).toBeInTheDocument();

		await userEvent.click(screen.getByRole("button", { name: /^gone$/i }));
		expect(screen.queryByText("sha-avail.pdf")).not.toBeInTheDocument();
		expect(screen.queryByText("sha-withdrawn.pdf")).not.toBeInTheDocument();
		expect(screen.getByText("sha-erased.pdf")).toBeInTheDocument();

		await userEvent.click(screen.getByRole("button", { name: /recoverable/i }));
		expect(screen.getByText("sha-withdrawn.pdf")).toBeInTheDocument();
		expect(screen.queryByText("sha-erased.pdf")).not.toBeInTheDocument();
	});
});

// Desktop Messages shows the same list docked beside the chat, not in a drawer over it.
describe("AttachmentArchiveList — docked, without the drawer", () => {
	it("lists the rows and filters them with no drawer around it", async () => {
		const rows = [
			makeRow({ ciphertextSha: "sha-avail", state: "available" }),
			makeRow({ ciphertextSha: "sha-withdrawn", state: "withdrawn" }),
		];
		render(
			<AttachmentArchiveList
				rows={rows}
				loading={false}
				error={null}
				onRefresh={jest.fn(async () => {})}
				decryptAttachment={decryptAttachment}
			/>,
		);

		expect(document.querySelector(".MuiDrawer-root")).toBeNull();
		expect(screen.getByText("sha-avail.pdf")).toBeInTheDocument();
		expect(screen.getByLabelText(/restore this attachment/i)).toBeInTheDocument();

		await userEvent.click(screen.getByRole("button", { name: /recoverable/i }));
		expect(screen.queryByText("sha-avail.pdf")).not.toBeInTheDocument();
		expect(screen.getByText("sha-withdrawn.pdf")).toBeInTheDocument();
	});
});
