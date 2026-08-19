import { useEffect, useRef, useState } from "react";
import { Box, Chip, CircularProgress, IconButton, Stack, Tooltip, Typography } from "@mui/material";
import InsertDriveFileOutlinedIcon from "@mui/icons-material/InsertDriveFileOutlined";
import ErrorOutlineIcon from "@mui/icons-material/ErrorOutlineOutlined";
import DownloadIcon from "@mui/icons-material/Download";
import type { ChatAttachment } from "../Utils/chatSocket";
import { fetchEncryptedBlob } from "../Utils/blossomBlob";
import { getNamespacedAccountInfo } from "../Utils/AuthContext";
import { CHAT_BLOSSOM_URL } from "../../config/api";
import { formatBytes, isOfficeExtension } from "../Utils/attachmentPolicy";

/** Extracts the ciphertext content-address hash from a Blossom blob URL (`{server}/media/{sha256}`) -- this is a different value from the `imeta` tag's own `x` field (the plaintext hash), and is what the server's BUD-11 `x` check on `GET` actually validates against. */
function ciphertextHashFromUrl(url: string): string {
	const segments = url.split("/").filter(Boolean);
	return segments[segments.length - 1] ?? "";
}

type LoadState = "idle" | "loading" | "ready" | "failed";

/**
 * A sender using a nominated Blossom server (AD-101 M8) has their attachment's own copy land in
 * our storage asynchronously, after the message already sent -- so a recipient opening it in
 * that short window would otherwise hit a 404 that looks like a permanent failure. A few quick
 * retries absorbs the common case; a real failure just takes a couple seconds longer to report.
 * This does not attempt the fuller "still arriving" UI treatment the plan leaves as an open
 * product question -- see the M8 ticket notes.
 */
const FETCH_RETRY_ATTEMPTS = 3;
const FETCH_RETRY_DELAY_MS = 1_500;

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

interface AttachmentBubbleProps {
	attachment: ChatAttachment;
	decryptAttachment: (imetaTagJson: string, ciphertext: Uint8Array) => Promise<Uint8Array>;
}

/**
 * Renders one attachment: fetches + decrypts eagerly for images (inline preview), and
 * on-demand (via the download action) for everything else. Per M4's AC, a downloaded/previewed
 * file is not assumed saved -- an explicit "not yet saved" marker plus a save action is shown
 * until the user has actually triggered a browser download, since the recipient's own device is
 * the durable copy in this design (Phase 6's lifecycle only guarantees a ~7-day active window).
 */
export function AttachmentBubble({ attachment, decryptAttachment }: AttachmentBubbleProps) {
	const isImage = attachment.mime.startsWith("image/");
	const [state, setState] = useState<LoadState>("idle");
	const [error, setError] = useState<string | null>(null);
	const [objectUrl, setObjectUrl] = useState<string | null>(null);
	const [saved, setSaved] = useState(false);
	const plaintextRef = useRef<Uint8Array | null>(null);

	const load = async (): Promise<Uint8Array | null> => {
		if (plaintextRef.current) {
			return plaintextRef.current;
		}
		setState("loading");
		setError(null);
		try {
			const accountInfo = getNamespacedAccountInfo();
			const nsec = accountInfo.nsec as string | undefined;
			if (!nsec) {
				throw new Error("Sign in with your private key to open attachments");
			}

			let ciphertext: Uint8Array | null = null;
			let lastError: unknown;
			for (let attempt = 1; attempt <= FETCH_RETRY_ATTEMPTS; attempt++) {
				try {
					ciphertext = await fetchEncryptedBlob(
						attachment.url,
						CHAT_BLOSSOM_URL,
						ciphertextHashFromUrl(attachment.url),
						nsec,
					);
					break;
				} catch (e) {
					lastError = e;
					if (attempt < FETCH_RETRY_ATTEMPTS) await delay(FETCH_RETRY_DELAY_MS);
				}
			}
			if (!ciphertext) {
				throw lastError instanceof Error ? lastError : new Error("This attachment could not be opened");
			}

			const plaintext = await decryptAttachment(attachment.imetaTagJson, ciphertext);
			plaintextRef.current = plaintext;
			setState("ready");
			return plaintext;
		} catch (e) {
			setState("failed");
			setError(e instanceof Error ? e.message : "This attachment could not be opened");
			return null;
		}
	};

	// Images preview inline automatically; every other type loads on demand (download click).
	useEffect(() => {
		if (isImage) {
			void load().then((plaintext) => {
				if (plaintext) {
					const blobUrl = URL.createObjectURL(new Blob([plaintext], { type: attachment.mime }));
					setObjectUrl(blobUrl);
				}
			});
		}
		return () => {
			setObjectUrl((prev) => {
				if (prev) URL.revokeObjectURL(prev);
				return null;
			});
		};
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [attachment.url]);

	const triggerDownload = async () => {
		const plaintext = state === "ready" && plaintextRef.current ? plaintextRef.current : await load();
		if (!plaintext) return;
		const blobUrl = URL.createObjectURL(new Blob([plaintext], { type: attachment.mime }));
		const a = document.createElement("a");
		a.href = blobUrl;
		a.download = attachment.filename;
		document.body.appendChild(a);
		a.click();
		a.remove();
		URL.revokeObjectURL(blobUrl);
		setSaved(true);
	};

	if (isImage) {
		return (
			<Box sx={{ maxWidth: 220 }}>
				<Box
					sx={{
						borderRadius: 1.5,
						overflow: "hidden",
						bgcolor: "grey.200",
						minHeight: 120,
						display: "flex",
						alignItems: "center",
						justifyContent: "center",
					}}
				>
					{state === "loading" && <CircularProgress size={22} />}
					{state === "failed" && <ErrorOutlineIcon color="error" />}
					{state === "ready" && objectUrl && (
						<img src={objectUrl} alt={attachment.filename} style={{ width: "100%", display: "block" }} />
					)}
				</Box>
				{state === "failed" && (
					<Typography variant="caption" color="error" sx={{ display: "block", mt: 0.5 }}>
						{error}
					</Typography>
				)}
				{state === "ready" && (
					<Stack direction="row" spacing={0.75} alignItems="center" sx={{ mt: 0.5 }}>
						{!saved && <Chip label="Not saved" size="small" color="warning" variant="outlined" sx={{ height: 20 }} />}
						<Tooltip title="Save to device">
							<IconButton size="small" onClick={() => void triggerDownload()}>
								<DownloadIcon sx={{ fontSize: 16 }} />
							</IconButton>
						</Tooltip>
					</Stack>
				)}
			</Box>
		);
	}

	return (
		<Stack
			direction="row"
			spacing={1}
			alignItems="center"
			sx={{
				px: 1.25,
				py: 1,
				borderRadius: 1.5,
				bgcolor: "rgba(0,0,0,0.04)",
				maxWidth: 260,
			}}
		>
			<InsertDriveFileOutlinedIcon sx={{ color: isOfficeExtension(attachment.filename) ? "primary.main" : "text.secondary" }} />
			<Box sx={{ flex: 1, minWidth: 0 }}>
				<Typography variant="body2" noWrap sx={{ fontWeight: 600 }}>
					{attachment.filename}
				</Typography>
				<Stack direction="row" spacing={0.75} alignItems="center">
					<Typography variant="caption" color="text.disabled">
						{attachment.originalSize ? formatBytes(attachment.originalSize) : ""}
					</Typography>
					{state === "ready" && !saved && (
						<Chip label="Not saved" size="small" color="warning" variant="outlined" sx={{ height: 18 }} />
					)}
					{state === "failed" && (
						<Typography variant="caption" color="error">
							{error}
						</Typography>
					)}
				</Stack>
			</Box>
			<Tooltip title="Download">
				<IconButton size="small" onClick={() => void triggerDownload()} disabled={state === "loading"}>
					{state === "loading" ? <CircularProgress size={16} /> : <DownloadIcon sx={{ fontSize: 18 }} />}
				</IconButton>
			</Tooltip>
		</Stack>
	);
}