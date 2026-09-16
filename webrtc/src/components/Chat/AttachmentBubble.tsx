import { useEffect, useRef, useState } from "react";
import { Box, Chip, CircularProgress, Dialog, IconButton, Stack, Tooltip, Typography } from "@mui/material";
import InsertDriveFileOutlinedIcon from "@mui/icons-material/InsertDriveFileOutlined";
import ErrorOutlineIcon from "@mui/icons-material/ErrorOutlineOutlined";
import DownloadIcon from "@mui/icons-material/Download";
import CloseIcon from "@mui/icons-material/Close";
import ZoomInIcon from "@mui/icons-material/ZoomIn";
import PlayArrowIcon from "@mui/icons-material/PlayArrow";
import RestoreIcon from "@mui/icons-material/Restore";
import type { ChatAttachment } from "../Utils/chatSocket";
import { BlossomHttpError, ciphertextHashFromUrl, fetchEncryptedBlob } from "../Utils/blossomBlob";
import { getNamespacedAccountInfo } from "../Utils/AuthContext";
import { CHAT_BLOSSOM_URL } from "../../config/api";
import { formatBytes, isOfficeExtension } from "../Utils/attachmentPolicy";
import { useAttachmentRestore } from "./useAttachmentRestore";
import { isAttachmentSaved, markAttachmentSaved } from "../Utils/attachmentSaveLog";
import { daysUntil, type BlobStatus } from "../Utils/attachmentArchive";
import { MLS_GROUP_NOT_READY_MESSAGE } from "../Utils/mlsChatSocket";

/** `withdrawn` is distinct from `failed` -- it's a self-service-recoverable state (AD-101
 * Phase 6/M5's lifecycle withdrawal), not an error. Only reached when the server's `GET`
 * responds with the dedicated `ATTACHMENT_WITHDRAWN` code, never inferred from a generic 404. */
type LoadState = "idle" | "loading" | "ready" | "failed" | "withdrawn";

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

/**
 * A page reload resumes the MLS session from its IndexedDB snapshot and re-finds the existing
 * group with this peer asynchronously (`MlsChatSocket.setup()`) -- there's a window right after
 * reload where `decryptAttachment` throws "MLS group is not ready yet" even though the group is
 * about to resolve on its own, no different in kind from the fetch retry above. Unlike that fetch
 * retry this is NOT about the mirror/M8 at all -- it hits any attachment click that lands in that
 * resume window, on either side of the conversation.
 *
 * This is resuming an already-known group, not a fresh handshake (no relay round-trips), but it
 * still has to load the WASM module and decode the whole snapshot from IndexedDB first, which
 * measured well past a flat 2s budget on a cold load -- so this backs off exponentially rather
 * than retrying at a short fixed interval, same shape as `mirrorWithRetry`'s backoff.
 */
const DECRYPT_RETRY_ATTEMPTS = 6;
const DECRYPT_RETRY_BASE_DELAY_MS = 500;

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Blocks the browser's own "open in new tab" / "copy address" / "save as" / drag-out affordances
 * on a media element. Deliberately limited, acknowledged scope (AD-101 M4 hardening addendum):
 * it stops a *passive* leak of a URL and raises the bar against casual exfiltration by whoever
 * is already viewing the message. It cannot and does not attempt to stop a technically
 * sophisticated authorized viewer from pulling decrypted bytes via DevTools -- no browser can
 * protect against that for content the viewer is allowed to see, in this app or any other.
 */
const noLeakProps = {
	onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
	draggable: false,
} as const;

/** Decodes an encrypted blob into a bitmap suitable for `drawImage`, without ever creating a
 * `URL.createObjectURL` for it -- images never get a fetchable/copyable `src` anywhere. */
async function decodeImageBitmap(plaintext: Uint8Array, mime: string): Promise<ImageBitmap> {
	return createImageBitmap(new Blob([plaintext], { type: mime }));
}

/**
 * Extracts a single poster frame from a decrypted video into a same-size `ImageBitmap`, using a
 * `<video>` element that is never attached to the DOM. The `blob:` URL this needs internally to
 * decode the video exists only for the lifetime of this function and is revoked before it
 * returns -- unlike the persistent inline thumbnail this replaces, there is never a moment where
 * a video `src` is visible/right-clickable in the rendered page for the thumbnail state.
 */
async function extractVideoPosterBitmap(plaintext: Uint8Array, mime: string): Promise<ImageBitmap> {
	const blobUrl = URL.createObjectURL(new Blob([plaintext], { type: mime }));
	try {
		const videoEl = document.createElement("video");
		videoEl.muted = true;
		videoEl.playsInline = true;
		videoEl.src = blobUrl;
		await new Promise<void>((resolve, reject) => {
			videoEl.onloadeddata = () => resolve();
			videoEl.onerror = () => reject(new Error("Could not read video"));
		});
		videoEl.currentTime = 0;
		await new Promise<void>((resolve) => {
			videoEl.onseeked = () => resolve();
		});
		return await createImageBitmap(videoEl);
	} finally {
		URL.revokeObjectURL(blobUrl);
	}
}

interface AttachmentBubbleProps {
	attachment: ChatAttachment;
	decryptAttachment: (imetaTagJson: string, ciphertext: Uint8Array) => Promise<Uint8Array>;
	/** This attachment's lifecycle status, from the conversation's status map
	 * (`useConversationAttachments`) -- optional so every existing call site and test keeps
	 * working without a status map wired up. Drives the "expires in N days" chip; withdrawn
	 * detection itself still comes from the fetch's own `ATTACHMENT_WITHDRAWN` code, not this
	 * prop, since the bubble must work correctly even when the status fetch failed or is stale. */
	status?: BlobStatus;
	/** The server clock the status map was computed against -- required alongside `status` so the
	 * expiry countdown never compares against a possibly-skewed browser clock. */
	serverNow?: string;
}

/**
 * Renders one attachment (AD-101 M4, hardened per the "eliminate navigable URLs" addendum).
 *
 * Images: decrypted eagerly and drawn onto a `<canvas>` -- never an `<img src>`, so there is no
 * URL to copy/open-in-new-tab in the first place, closing the passive-leak gap a plain `<img>`
 * has (confirmed exploitable: a copied `blob:` URL still resolves in a same-profile new tab).
 *
 * Video: the plaintext decrypts eagerly (like images) so a poster-frame thumbnail can show
 * automatically, but that decryption never produces a DOM-attached, right-clickable `<video
 * src>` -- the poster is drawn to canvas via a detached, never-mounted `<video>` element whose
 * own `blob:` URL is created and revoked within a single helper call (see
 * `extractVideoPosterBitmap`), so nothing with a real `src` exists in the persistent DOM. The one
 * unavoidable exception is the enlarged lightbox itself, where native `<video>` playback needs a
 * real `blob:` URL -- created only when the dialog opens and revoked the instant it closes,
 * which is the documented, accepted residual gap for video (see the plan's addendum for why
 * closing it fully needs an MSE/fragmented-mp4 remux, out of scope here).
 *
 * Every other file type stays download-only, unchanged.
 */
export function AttachmentBubble({ attachment, decryptAttachment, status, serverNow }: AttachmentBubbleProps) {
	const isImage = attachment.mime.startsWith("image/");
	const isVideo = attachment.mime.startsWith("video/");
	const isMedia = isImage || isVideo;
	const [state, setState] = useState<LoadState>("idle");
	const [error, setError] = useState<string | null>(null);
	const accountNpub = getNamespacedAccountInfo().npub as string | undefined;
	const [saved, setSaved] = useState(() => !!accountNpub && isAttachmentSaved(accountNpub, attachment.plaintextSha256));
	const [enlarged, setEnlarged] = useState(false);
	const expiresInDays =
		status && !status.withdrawn_at && status.withdraws_at && serverNow
			? daysUntil(status.withdraws_at, serverNow)
			: undefined;
	const [videoObjectUrl, setVideoObjectUrl] = useState<string | null>(null);
	const plaintextRef = useRef<Uint8Array | null>(null);
	const thumbCanvasRef = useRef<HTMLCanvasElement>(null);
	const enlargedCanvasRef = useRef<HTMLCanvasElement>(null);
	const bitmapRef = useRef<ImageBitmap | null>(null);

	const drawToCanvas = (canvas: HTMLCanvasElement | null, bitmap: ImageBitmap, maxSize: number) => {
		if (!canvas) return;
		const scale = Math.min(1, maxSize / Math.max(bitmap.width, bitmap.height));
		canvas.width = Math.round(bitmap.width * scale);
		canvas.height = Math.round(bitmap.height * scale);
		const ctx = canvas.getContext("2d");
		ctx?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
	};

	/** Fetches + decrypts the plaintext (shared by both the eager image path and the on-demand
	 * video path), retrying the fetch to absorb the M8 "still mirroring" window. */
	const fetchAndDecrypt = async (): Promise<Uint8Array | null> => {
		if (plaintextRef.current) return plaintextRef.current;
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
					// A withdrawn attachment won't become fetchable through retries alone -- it
					// needs an explicit restore action, so stop immediately rather than waiting
					// out the full retry budget before showing the Restore button.
					if (e instanceof BlossomHttpError && e.code === "ATTACHMENT_WITHDRAWN") break;
					if (attempt < FETCH_RETRY_ATTEMPTS) await delay(FETCH_RETRY_DELAY_MS);
				}
			}
			if (!ciphertext) {
				if (lastError instanceof BlossomHttpError && lastError.code === "ATTACHMENT_WITHDRAWN") {
					setState("withdrawn");
					return null;
				}
				throw lastError instanceof Error ? lastError : new Error("This attachment could not be opened");
			}

			let plaintext: Uint8Array | undefined;
			for (let attempt = 1; attempt <= DECRYPT_RETRY_ATTEMPTS; attempt++) {
				try {
					plaintext = await decryptAttachment(attachment.imetaTagJson, ciphertext);
					break;
				} catch (e) {
					const groupNotReady = e instanceof Error && e.message === MLS_GROUP_NOT_READY_MESSAGE;
					if (!groupNotReady || attempt === DECRYPT_RETRY_ATTEMPTS) throw e;
					await delay(DECRYPT_RETRY_BASE_DELAY_MS * 2 ** (attempt - 1));
				}
			}
			plaintextRef.current = plaintext as Uint8Array;
			setState("ready");
			return plaintextRef.current;
		} catch (e) {
			setState("failed");
			setError(e instanceof Error ? e.message : "This attachment could not be opened");
			return null;
		}
	};

	const ciphertextSha = ciphertextHashFromUrl(attachment.url);
	const { restore, isRestoring, errorFor } = useAttachmentRestore();
	const restoring = isRestoring(ciphertextSha);
	const handleRestore = async () => {
		if (restoring) return;
		setError(null);
		const ok = await restore(ciphertextSha);
		if (!ok) {
			setError(errorFor(ciphertextSha));
			return;
		}
		setState("idle");
		if (isImage) {
			void loadImage();
		} else if (isVideo) {
			setPosterLoaded(false);
			void loadVideoPoster();
		}
	};

	// Images: decrypt eagerly and draw the thumbnail immediately -- no on-demand step needed
	// since a canvas never exposes a copyable/openable URL regardless of when it's populated.
	// Extracted as its own function (not inlined in the effect below) so `handleRestore` above
	// can re-run the same load after a successful restore, without duplicating this logic.
	const loadImage = async () => {
		const plaintext = await fetchAndDecrypt();
		if (!plaintext) return;
		const bitmap = await decodeImageBitmap(plaintext, attachment.mime);
		bitmapRef.current = bitmap;
		drawToCanvas(thumbCanvasRef.current, bitmap, 220);
		setState("ready");
	};

	useEffect(() => {
		if (isImage) void loadImage();
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [attachment.url, isImage]);

	// Video: decrypts eagerly (for the auto-shown poster), but only ever via a detached
	// <video>+canvas that never touches the rendered DOM -- see the component doc comment.
	const [posterLoaded, setPosterLoaded] = useState(false);
	const loadVideoPoster = async () => {
		if (posterLoaded || state === "loading") return;
		setState("loading");
		const plaintext = await fetchAndDecrypt();
		if (!plaintext) return;
		try {
			const bitmap = await extractVideoPosterBitmap(plaintext, attachment.mime);
			drawToCanvas(thumbCanvasRef.current, bitmap, 220);
			setPosterLoaded(true);
			setState("ready");
		} catch {
			setState("ready"); // poster extraction failing shouldn't block playback -- fall back to a plain play icon
			setPosterLoaded(true);
		}
	};

	useEffect(() => {
		if (isVideo) void loadVideoPoster();
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [attachment.url, isVideo]);

	const openEnlarged = () => {
		if (state !== "ready") return;
		if (isVideo && plaintextRef.current) {
			setVideoObjectUrl(URL.createObjectURL(new Blob([plaintextRef.current], { type: attachment.mime })));
		}
		setEnlarged(true);
	};

	// A callback ref, not a `useEffect`, because MUI's Dialog/Modal doesn't mount its portal
	// content in the same render pass as `open` flipping true -- it defers by an extra tick
	// (confirmed via debug logging: an effect keyed on `enlarged` fired with the canvas still
	// null). A callback ref fires exactly when the node actually attaches, whenever that is, so
	// it's correct regardless of Dialog's internal mount timing -- and naturally re-fires on
	// every reopen too, since `keepMounted` is false and the canvas unmounts/remounts each time.
	const enlargedCanvasCallbackRef = (node: HTMLCanvasElement | null) => {
		enlargedCanvasRef.current = node;
		if (node && isImage && bitmapRef.current) {
			drawToCanvas(node, bitmapRef.current, 1200);
		}
	};

	const closeEnlarged = () => {
		setEnlarged(false);
		setVideoObjectUrl((prev) => {
			if (prev) URL.revokeObjectURL(prev);
			return null;
		});
	};

	useEffect(() => {
		return () => {
			bitmapRef.current?.close();
			if (videoObjectUrl) URL.revokeObjectURL(videoObjectUrl);
		};
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, []);

	const triggerDownload = async () => {
		const plaintext = plaintextRef.current ?? (await fetchAndDecrypt());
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
		if (accountNpub) markAttachmentSaved(accountNpub, attachment.plaintextSha256);
	};

	if (isMedia) {
		return (
			<Box sx={{ maxWidth: 220 }}>
				<Box
					onClick={openEnlarged}
					sx={{
						position: "relative",
						borderRadius: 1.5,
						overflow: "hidden",
						bgcolor: "grey.900",
						minHeight: 120,
						display: "flex",
						alignItems: "center",
						justifyContent: "center",
						cursor: state === "ready" ? "pointer" : "default",
					}}
				>
					{(state === "loading" || (isVideo && state === "ready" && !posterLoaded)) && (
						<CircularProgress size={22} sx={{ color: "grey.100" }} />
					)}
					{(state === "failed" || state === "withdrawn") && <ErrorOutlineIcon color="error" />}
					<canvas
						ref={thumbCanvasRef}
						style={{ width: "100%", display: state === "ready" && (isImage || posterLoaded) ? "block" : "none" }}
						{...noLeakProps}
					/>
					{state === "ready" && posterLoaded && isVideo && (
						<Box
							sx={{
								position: "absolute",
								inset: 0,
								display: "flex",
								alignItems: "center",
								justifyContent: "center",
								bgcolor: "rgba(0,0,0,0.25)",
							}}
						>
							<PlayArrowIcon sx={{ color: "common.white", fontSize: 40 }} />
						</Box>
					)}
					{state === "ready" && isImage && (
						<Box
							sx={{
								position: "absolute",
								top: 4,
								right: 4,
								bgcolor: "rgba(0,0,0,0.5)",
								borderRadius: "50%",
								width: 22,
								height: 22,
								display: "flex",
								alignItems: "center",
								justifyContent: "center",
							}}
						>
							<ZoomInIcon sx={{ color: "common.white", fontSize: 14 }} />
						</Box>
					)}
				</Box>
				{state === "failed" && (
					<Typography variant="caption" color="error" sx={{ display: "block", mt: 0.5 }}>
						{error}
					</Typography>
				)}
				{state === "withdrawn" && (
					<Stack spacing={0.25} sx={{ mt: 0.5 }}>
						<Typography variant="caption" color="text.disabled">
							No longer available
						</Typography>
						<Stack direction="row" spacing={0.75} sx={{ alignItems: "center" }}>
							<Tooltip title="Restore this attachment">
								<span>
									<IconButton size="small" onClick={() => void handleRestore()} disabled={restoring}>
										{restoring ? <CircularProgress size={14} /> : <RestoreIcon sx={{ fontSize: 16 }} />}
									</IconButton>
								</span>
							</Tooltip>
							{error && (
								<Typography variant="caption" color="error">
									{error}
								</Typography>
							)}
						</Stack>
					</Stack>
				)}
				{state === "ready" && (
					<Stack direction="row" spacing={0.75} sx={{ alignItems: "center", mt: 0.5, flexWrap: "wrap", rowGap: 0.5 }}>
						{!saved && <Chip label="Not saved" size="small" color="warning" variant="outlined" sx={{ height: 20 }} />}
						{expiresInDays !== undefined && expiresInDays <= 3 && (
							<Chip
								label={`Expires in ${Math.max(expiresInDays, 0)}d`}
								size="small"
								color={expiresInDays <= 1 ? "error" : "warning"}
								variant="outlined"
								sx={{ height: 20 }}
							/>
						)}
						<Tooltip title="Save to device">
							<IconButton size="small" onClick={() => void triggerDownload()}>
								<DownloadIcon sx={{ fontSize: 16 }} />
							</IconButton>
						</Tooltip>
					</Stack>
				)}

				<Dialog
					open={enlarged}
					onClose={closeEnlarged}
					maxWidth="lg"
					slotProps={{ paper: { sx: { bgcolor: "common.black", boxShadow: "none" } } }}
				>
					<Box sx={{ position: "relative" }}>
						<IconButton
							onClick={closeEnlarged}
							sx={{ position: "absolute", top: 4, right: 4, color: "common.white", zIndex: 1 }}
						>
							<CloseIcon />
						</IconButton>
						{isImage && (
							<canvas
								ref={enlargedCanvasCallbackRef}
								style={{ maxWidth: "90vw", maxHeight: "85vh", display: "block", margin: "0 auto" }}
								{...noLeakProps}
							/>
						)}
						{isVideo && videoObjectUrl && (
							<video
								src={videoObjectUrl}
								controls
								autoPlay
								controlsList="nodownload noremoteplayback"
								disablePictureInPicture
								style={{ maxWidth: "90vw", maxHeight: "85vh", display: "block", margin: "0 auto" }}
								{...noLeakProps}
							/>
						)}
					</Box>
				</Dialog>
			</Box>
		);
	}

	return (
		<Stack
			direction="row"
			spacing={1}
			sx={{
				alignItems: "center",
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
				<Stack direction="row" spacing={0.75} sx={{ alignItems: "center", flexWrap: "wrap", rowGap: 0.5 }}>
					<Typography variant="caption" color="text.disabled">
						{attachment.originalSize ? formatBytes(attachment.originalSize) : ""}
					</Typography>
					{/* Deliberately not gated on `state === "ready"`: a document never fetches until
					    the user clicks Download, so gating on "ready" made this chip unreachable -- it
					    only became true in the same tick `setSaved(true)` hid it again. The chip's job
					    is "this file is not on your device yet," which is knowable before any fetch. */}
					{state !== "failed" && state !== "withdrawn" && !saved && (
						<Chip label="Not saved" size="small" color="warning" variant="outlined" sx={{ height: 18 }} />
					)}
					{state !== "withdrawn" && expiresInDays !== undefined && expiresInDays <= 3 && (
						<Chip
							label={`Expires in ${Math.max(expiresInDays, 0)}d`}
							size="small"
							color={expiresInDays <= 1 ? "error" : "warning"}
							variant="outlined"
							sx={{ height: 18 }}
						/>
					)}
					{state === "failed" && (
						<Typography variant="caption" color="error">
							{error}
						</Typography>
					)}
					{state === "withdrawn" && (
						<Typography variant="caption" color="text.disabled">
							No longer available{error ? ` — ${error}` : ""}
						</Typography>
					)}
				</Stack>
			</Box>
			{state === "withdrawn" ? (
				<Tooltip title="Restore this attachment">
					<span>
						<IconButton size="small" onClick={() => void handleRestore()} disabled={restoring}>
							{restoring ? <CircularProgress size={16} /> : <RestoreIcon sx={{ fontSize: 18 }} />}
						</IconButton>
					</span>
				</Tooltip>
			) : (
				<Tooltip title="Download">
					<IconButton size="small" onClick={() => void triggerDownload()} disabled={state === "loading"}>
						{state === "loading" ? <CircularProgress size={16} /> : <DownloadIcon sx={{ fontSize: 18 }} />}
					</IconButton>
				</Tooltip>
			)}
		</Stack>
	);
}
