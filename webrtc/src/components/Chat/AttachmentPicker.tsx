import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from "react";
import { Box, IconButton, Stack, Tooltip, Typography, CircularProgress } from "@mui/material";
import AttachFileIcon from "@mui/icons-material/AttachFile";
import ErrorOutlineIcon from "@mui/icons-material/ErrorOutlineOutlined";
import RefreshIcon from "@mui/icons-material/Refresh";
import CloseIcon from "@mui/icons-material/Close";
import InsertDriveFileOutlinedIcon from "@mui/icons-material/InsertDriveFileOutlined";
import { parseImetaTag, type ChatAttachment } from "../Utils/chatSocket";
import type { EncryptedAttachment } from "../Utils/mlsEngine";
import { uploadAttachmentBlob } from "../Utils/blossomBlob";
import { getNamespacedAccountInfo } from "../Utils/AuthContext";
import { convertToHex } from "../Utils/NostrUtilsGlobal";
import { ATTACHMENT_ACCEPT, formatBytes, resolveAttachmentType } from "../Utils/attachmentPolicy";

/**
 * Reusable file-attach control for the MLS chat (AD-101 M4). Encrypts and uploads each picked
 * file immediately (queued -> encrypting -> uploading -> done | failed, with retry), and
 * reports the currently-ready set to the parent via `onAttachmentsChange` -- the parent decides
 * when to actually call `sendMessage` with them (e.g. on hitting Send).
 *
 * Encryption/decryption never leaves this component and `AttachmentBubble`; the parent only
 * ever sees the resulting {@link ChatAttachment} metadata, never raw bytes or wasm handles.
 */

export interface PreparedAttachment {
	attachment: EncryptedAttachment;
	buildImetaTag: (url: string) => Promise<string>;
}

export interface AttachmentPickerHandle {
	/** Clears the queue -- call after a successful send so the picker doesn't re-attach the last batch. */
	clear: () => void;
	/** True while any file is still encrypting/uploading -- gate the Send button on this. */
	hasPending: () => boolean;
}

interface QueuedFile {
	id: string;
	file: File;
	status: "encrypting" | "uploading" | "done" | "failed";
	error?: string;
	result?: ChatAttachment;
}

interface AttachmentPickerProps {
	peerNpub: string;
	disabled?: boolean;
	prepareAttachment: (
		bytes: Uint8Array,
		mime: string,
		filename: string,
		maxSizeBytes: number,
	) => Promise<PreparedAttachment>;
	onAttachmentsChange: (attachments: ChatAttachment[]) => void;
}

export const AttachmentPicker = forwardRef<AttachmentPickerHandle, AttachmentPickerProps>(
	function AttachmentPicker({ peerNpub, disabled, prepareAttachment, onAttachmentsChange }, ref) {
		const [queue, setQueue] = useState<QueuedFile[]>([]);
		const inputRef = useRef<HTMLInputElement>(null);

		// Reports the ready ("done") attachments to the parent whenever `queue` changes, in an
		// effect rather than inline inside a setQueue updater -- calling the parent's setState
		// synchronously from within this component's own updater function is exactly the unsafe
		// "Cannot update a component while rendering a different component" pattern React warns
		// about, and could silently drop/desync the parent's `attachments` state, so Send would
		// fire with zero attachments even though the upload had already succeeded.
		useEffect(() => {
			onAttachmentsChange(
				queue.filter((q): q is QueuedFile & { result: ChatAttachment } => q.status === "done" && !!q.result).map((q) => q.result),
			);
			// eslint-disable-next-line react-hooks/exhaustive-deps
		}, [queue]);

		useImperativeHandle(
			ref,
			() => ({
				clear: () => {
					setQueue([]);
					onAttachmentsChange([]);
				},
				hasPending: () => queue.some((q) => q.status === "encrypting" || q.status === "uploading"),
			}),
			[queue, onAttachmentsChange],
		);

		const runUpload = useCallback(
			async (id: string, file: File) => {
				try {
					const bytes = new Uint8Array(await file.arrayBuffer());
					const typeCheck = resolveAttachmentType(file.name, bytes);
					if (!typeCheck.ok) {
						setQueue((prev) => prev.map((q) => (q.id === id ? { ...q, status: "failed" as const, error: typeCheck.reason } : q)));
						return;
					}

					setQueue((prev) => prev.map((q) => (q.id === id ? { ...q, status: "encrypting" as const } : q)));
					const { attachment, buildImetaTag } = await prepareAttachment(
						bytes,
						typeCheck.mime,
						file.name,
						typeCheck.maxBytes,
					);

					setQueue((prev) => prev.map((q) => (q.id === id ? { ...q, status: "uploading" as const } : q)));
					const accountInfo = getNamespacedAccountInfo();
					const nsec = accountInfo.nsec as string | undefined;
					const peerPubkeyHex = convertToHex(peerNpub);
					if (!nsec || !peerPubkeyHex) {
						throw new Error("Sign in with your private key to send attachments");
					}
					const url = await uploadAttachmentBlob(
						attachment.ciphertext,
						attachment.ciphertextSha256(),
						nsec,
						peerPubkeyHex,
					);
					const tagArray = JSON.parse(await buildImetaTag(url)) as string[];
					const parsed = parseImetaTag(tagArray);
					if (!parsed) {
						throw new Error("Failed to build the attachment reference");
					}
					const meta = JSON.parse(attachment.metaJson()) as {
						originalSize?: number;
						encryptedSize?: number;
					};
					const result: ChatAttachment = {
						...parsed,
						originalSize: meta.originalSize,
						encryptedSize: meta.encryptedSize,
					};

					setQueue((prev) => prev.map((q) => (q.id === id ? { ...q, status: "done" as const, result } : q)));
				} catch (e) {
					setQueue((prev) =>
						prev.map((q) =>
							q.id === id ? { ...q, status: "failed" as const, error: e instanceof Error ? e.message : "Upload failed" } : q,
						),
					);
				}
			},
			[peerNpub, prepareAttachment],
		);

		const handleFiles = useCallback(
			(files: FileList | null) => {
				if (!files || files.length === 0) return;
				const entries: QueuedFile[] = Array.from(files).map((file) => ({
					id: crypto.randomUUID(),
					file,
					status: "encrypting",
				}));
				setQueue((prev) => [...prev, ...entries]);
				entries.forEach((entry) => void runUpload(entry.id, entry.file));
			},
			[runUpload],
		);

		const removeFile = useCallback((id: string) => {
			setQueue((prev) => prev.filter((q) => q.id !== id));
		}, []);

		const retryFile = useCallback(
			(entry: QueuedFile) => {
				setQueue((prev) => prev.map((q) => (q.id === entry.id ? { ...q, status: "encrypting", error: undefined } : q)));
				void runUpload(entry.id, entry.file);
			},
			[runUpload],
		);

		return (
			<Box>
				<input
					ref={inputRef}
					type="file"
					multiple
					accept={ATTACHMENT_ACCEPT}
					hidden
					onChange={(e) => {
						handleFiles(e.target.files);
						e.target.value = "";
					}}
				/>
				<Tooltip title="Attach a file">
					<span>
						<IconButton disabled={disabled} onClick={() => inputRef.current?.click()} sx={{ mb: 0.25 }}>
							<AttachFileIcon />
						</IconButton>
					</span>
				</Tooltip>

				{queue.length > 0 && (
					<Stack spacing={0.5} sx={{ mt: 1 }}>
						{queue.map((q) => (
							<Stack
								key={q.id}
								direction="row"
								spacing={1}
								sx={{
									alignItems: "center",
									px: 1,
									py: 0.5,
									borderRadius: 1.5,
									bgcolor: q.status === "failed" ? "error.50" : "grey.50",
									border: "1px solid",
									borderColor: q.status === "failed" ? "error.light" : "divider",
								}}
							>
								<InsertDriveFileOutlinedIcon sx={{ fontSize: 18, color: "text.disabled" }} />
								<Box sx={{ flex: 1, minWidth: 0 }}>
									<Typography variant="caption" noWrap sx={{ display: "block", fontWeight: 600 }}>
										{q.file.name}
									</Typography>
									<Typography variant="caption" color={q.status === "failed" ? "error" : "text.disabled"}>
										{q.status === "encrypting" && "Encrypting…"}
										{q.status === "uploading" && "Uploading…"}
										{q.status === "done" && formatBytes(q.file.size)}
										{q.status === "failed" && (q.error ?? "Failed")}
									</Typography>
								</Box>
								{(q.status === "encrypting" || q.status === "uploading") && <CircularProgress size={14} />}
								{q.status === "failed" && (
									<Tooltip title="Retry">
										<IconButton size="small" onClick={() => retryFile(q)}>
											<RefreshIcon sx={{ fontSize: 16 }} />
										</IconButton>
									</Tooltip>
								)}
								{q.status === "failed" && <ErrorOutlineIcon color="error" sx={{ fontSize: 16 }} />}
								<Tooltip title="Remove">
									<IconButton size="small" onClick={() => removeFile(q.id)}>
										<CloseIcon sx={{ fontSize: 16 }} />
									</IconButton>
								</Tooltip>
							</Stack>
						))}
					</Stack>
				)}
			</Box>
		);
	},
);