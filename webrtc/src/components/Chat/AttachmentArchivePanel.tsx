import { useMemo, useState } from "react";
import {
	Box,
	Chip,
	CircularProgress,
	Collapse,
	Drawer,
	IconButton,
	Stack,
	ToggleButton,
	ToggleButtonGroup,
	Tooltip,
	Typography,
	Alert,
	Button,
	useMediaQuery,
	useTheme,
} from "@mui/material";
import CloseIcon from "@mui/icons-material/Close";
import RefreshIcon from "@mui/icons-material/Refresh";
import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import ExpandLessIcon from "@mui/icons-material/ExpandLess";
import RestoreIcon from "@mui/icons-material/Restore";
import InsertDriveFileOutlinedIcon from "@mui/icons-material/InsertDriveFileOutlined";
import ImageOutlinedIcon from "@mui/icons-material/ImageOutlined";
import ErrorOutlineIcon from "@mui/icons-material/ErrorOutlineOutlined";
import { format } from "date-fns";
import type { ArchiveRow } from "../Utils/attachmentArchive";
import { formatBytes } from "../Utils/attachmentPolicy";
import { AttachmentBubble } from "./AttachmentBubble";
import { useAttachmentRestore } from "./useAttachmentRestore";
import { showAlert } from "../Utils/AlertContext";

interface AttachmentArchiveListProps {
	rows: ArchiveRow[];
	loading: boolean;
	error: string | null;
	onRefresh: () => Promise<void>;
	decryptAttachment: (imetaTagJson: string, ciphertext: Uint8Array) => Promise<Uint8Array>;
}

interface AttachmentArchivePanelProps extends AttachmentArchiveListProps {
	open: boolean;
	onClose: () => void;
	conversationName: string;
}

type Filter = "all" | "expiring" | "recoverable" | "gone";

/** Concurrency cap for Restore-all: each call mints and Schnorr-signs a fresh kind-24242 event
 * and hits the server, so firing all of them at once for a large archive is needless load. */
const RESTORE_ALL_CONCURRENCY = 3;

async function runWithConcurrency<T>(items: T[], limit: number, worker: (item: T) => Promise<void>): Promise<void> {
	let index = 0;
	async function next(): Promise<void> {
		const i = index++;
		if (i >= items.length) return;
		await worker(items[i]);
		return next();
	}
	await Promise.all(Array.from({ length: Math.min(limit, items.length) }, next));
}

/**
 * Per-conversation Files/archive panel (AD-101 Phase 6 recovery). Makes withdrawn attachments
 * discoverable and recoverable without requiring a user to scroll chat history until a bubble
 * happens to mount and its fetch fails -- that was the only way to find a withdrawn file before
 * this existed.
 *
 * Renders a lightweight row per attachment by default and mounts a real `AttachmentBubble` only
 * for the one row a user expands (`Collapse`, at most one open at a time) -- `AttachmentBubble`
 * decrypts images/videos eagerly on mount, so rendering one per row unconditionally would
 * re-decrypt every image in the conversation the instant the panel opens.
 */
export function AttachmentArchivePanel({ open, onClose, conversationName, ...list }: AttachmentArchivePanelProps) {
	const theme = useTheme();
	const isMobile = useMediaQuery(theme.breakpoints.down("md"));

	return (
		<Drawer anchor={isMobile ? "bottom" : "right"} open={open} onClose={onClose}>
			<Box
				sx={{
					width: isMobile ? "100vw" : 380,
					height: isMobile ? "80vh" : "100%",
					display: "flex",
					flexDirection: "column",
				}}
			>
				<Stack
					direction="row"
					sx={{ alignItems: "center", px: 2, py: 1.5, borderBottom: "1px solid", borderColor: "divider" }}
				>
					<Box sx={{ flex: 1, minWidth: 0 }}>
						<Typography variant="subtitle1" sx={{ fontWeight: 700 }} noWrap>
							Files
						</Typography>
						<Typography variant="caption" color="text.secondary" noWrap>
							{conversationName}
						</Typography>
					</Box>
					<Tooltip title="Refresh">
						<span>
							<IconButton size="small" onClick={() => void list.onRefresh()} disabled={list.loading}>
								<RefreshIcon fontSize="small" />
							</IconButton>
						</span>
					</Tooltip>
					<IconButton size="small" onClick={onClose}>
						<CloseIcon fontSize="small" />
					</IconButton>
				</Stack>
				<AttachmentArchiveList {...list} />
			</Box>
		</Drawer>
	);
}

/** The Files panel's contents without the drawer, for the details panel docked beside the chat. */
export function AttachmentArchiveList({ rows, loading, error, onRefresh, decryptAttachment }: AttachmentArchiveListProps) {
	const [filter, setFilter] = useState<Filter>("all");
	const [expandedSha, setExpandedSha] = useState<string | null>(null);
	const [restoringAll, setRestoringAll] = useState(false);
	const { restore, isRestoring, errorFor } = useAttachmentRestore();

	const expiringCount = rows.filter((r) => r.state === "available" && r.expiresInDays !== undefined && r.expiresInDays <= 3).length;
	const withdrawnRows = rows.filter((r) => r.state === "withdrawn");

	const visibleRows = useMemo(() => {
		switch (filter) {
			case "expiring":
				return rows.filter((r) => r.state === "available" && r.expiresInDays !== undefined && r.expiresInDays <= 3);
			case "recoverable":
				return rows.filter((r) => r.state === "withdrawn");
			case "gone":
				return rows.filter((r) => r.state === "erased");
			default:
				return rows;
		}
	}, [rows, filter]);

	const handleRestoreOne = async (sha: string) => {
		const ok = await restore(sha);
		if (ok) await onRefresh();
	};

	const handleRestoreAll = async () => {
		setRestoringAll(true);
		let succeeded = 0;
		try {
			await runWithConcurrency(withdrawnRows, RESTORE_ALL_CONCURRENCY, async (row) => {
				if (await restore(row.ciphertextSha)) succeeded++;
			});
		} finally {
			setRestoringAll(false);
			await onRefresh();
			const total = withdrawnRows.length;
			if (succeeded === total) {
				showAlert(`Restored ${succeeded} file${succeeded === 1 ? "" : "s"}.`, "success");
			} else {
				showAlert(`Restored ${succeeded} of ${total} files. Try again for the rest.`, "warning");
			}
		}
	};

	return (
		<>
			{(expiringCount > 0 || withdrawnRows.length > 0) && (
				<Box sx={{ px: 2, py: 1.25, borderBottom: "1px solid", borderColor: "divider" }}>
					<Stack spacing={0.5}>
						{expiringCount > 0 && (
							<Typography variant="caption" color="warning.main">
								{expiringCount} file{expiringCount === 1 ? "" : "s"} expiring soon
							</Typography>
						)}
						{withdrawnRows.length > 0 && (
							<Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
								<Typography variant="caption" color="text.secondary">
									{withdrawnRows.length} file{withdrawnRows.length === 1 ? "" : "s"} can be restored
								</Typography>
								<Button
									size="small"
									variant="outlined"
									startIcon={restoringAll ? <CircularProgress size={12} /> : <RestoreIcon sx={{ fontSize: 14 }} />}
									disabled={restoringAll}
									onClick={() => void handleRestoreAll()}
									sx={{ textTransform: "none", ml: "auto" }}
								>
									Restore all
								</Button>
							</Stack>
						)}
					</Stack>
				</Box>
			)}

			<Box sx={{ px: 2, py: 1, borderBottom: "1px solid", borderColor: "divider" }}>
				<ToggleButtonGroup
					size="small"
					exclusive
					value={filter}
					onChange={(_, v) => v && setFilter(v)}
					sx={{ flexWrap: "wrap" }}
				>
					<ToggleButton value="all" sx={{ textTransform: "none", px: 1.25 }}>
						All
					</ToggleButton>
					<ToggleButton value="expiring" sx={{ textTransform: "none", px: 1.25 }}>
						Expiring soon
					</ToggleButton>
					<ToggleButton value="recoverable" sx={{ textTransform: "none", px: 1.25 }}>
						Recoverable
					</ToggleButton>
					<ToggleButton value="gone" sx={{ textTransform: "none", px: 1.25 }}>
						Gone
					</ToggleButton>
				</ToggleButtonGroup>
			</Box>

			<Box sx={{ flex: 1, overflowY: "auto" }}>
				{error && (
					<Alert severity="error" sx={{ m: 2 }}>
						{error}
					</Alert>
				)}
				{loading && rows.length === 0 && (
					<Box sx={{ display: "flex", justifyContent: "center", py: 4 }}>
						<CircularProgress size={22} />
					</Box>
				)}
				{!loading && !error && visibleRows.length === 0 && (
					<Typography variant="body2" color="text.secondary" sx={{ textAlign: "center", py: 4, px: 2 }}>
						No files in this view.
					</Typography>
				)}

				{visibleRows.map((row) => {
					const isExpanded = expandedSha === row.ciphertextSha;
					const isRestorable = row.state === "available" || row.state === "withdrawn";
					return (
						<Box key={row.ciphertextSha} sx={{ borderBottom: "1px solid", borderColor: "divider" }}>
							<Stack
								direction="row"
								spacing={1.25}
								sx={{ alignItems: "center", px: 2, py: 1.25 }}
							>
								{row.attachment.mime.startsWith("image/") || row.attachment.mime.startsWith("video/") ? (
									<ImageOutlinedIcon
										sx={{ color: row.state === "erased" ? "text.disabled" : "text.secondary" }}
									/>
								) : (
									<InsertDriveFileOutlinedIcon
										sx={{ color: row.state === "erased" ? "text.disabled" : "text.secondary" }}
									/>
								)}
								<Box sx={{ flex: 1, minWidth: 0 }}>
									<Typography
										variant="body2"
										noWrap
										sx={{
											fontWeight: 600,
											textDecoration: row.state === "erased" ? "line-through" : "none",
											color: row.state === "erased" ? "text.disabled" : "text.primary",
										}}
									>
										{row.attachment.filename}
									</Typography>
									<RowSecondary row={row} />
								</Box>
								{row.state === "withdrawn" && (
									<Tooltip title="Restore this attachment">
										<span>
											<IconButton
												size="small"
												disabled={isRestoring(row.ciphertextSha)}
												onClick={() => void handleRestoreOne(row.ciphertextSha)}
											>
												{isRestoring(row.ciphertextSha) ? (
													<CircularProgress size={16} />
												) : (
													<RestoreIcon sx={{ fontSize: 18 }} />
												)}
											</IconButton>
										</span>
									</Tooltip>
								)}
								{isRestorable && (
									<Tooltip title={isExpanded ? "Hide" : "Open"}>
										<IconButton
											size="small"
											onClick={() => setExpandedSha(isExpanded ? null : row.ciphertextSha)}
										>
											{isExpanded ? (
												<ExpandLessIcon sx={{ fontSize: 18 }} />
											) : (
												<ExpandMoreIcon sx={{ fontSize: 18 }} />
											)}
										</IconButton>
									</Tooltip>
								)}
							</Stack>
							{errorFor(row.ciphertextSha) && (
								<Typography variant="caption" color="error" sx={{ display: "block", px: 2, pb: 1 }}>
									{errorFor(row.ciphertextSha)}
								</Typography>
							)}
							{isRestorable && (
								// `unmountOnExit` is load-bearing, not cosmetic: without it Collapse keeps
								// its children mounted while merely visually collapsed, which would mount
								// an AttachmentBubble (and its eager image/video decrypt-on-mount) for every
								// row the instant the panel opens -- exactly what "mount lazily" means to
								// avoid re-decrypting every attachment in the conversation at once.
								<Collapse in={isExpanded} unmountOnExit>
									<Box sx={{ px: 2, pb: 1.5 }}>
										<AttachmentBubble attachment={row.attachment} decryptAttachment={decryptAttachment} />
									</Box>
								</Collapse>
							)}
						</Box>
					);
				})}
			</Box>
		</>
	);
}

function RowSecondary({ row }: { row: ArchiveRow }) {
	if (row.state === "available") {
		return (
			<Stack direction="row" spacing={0.75} sx={{ alignItems: "center" }}>
				<Typography variant="caption" color="text.secondary">
					{formatBytes(row.status?.size_bytes ?? row.attachment.originalSize ?? 0)}
				</Typography>
				{row.expiresInDays !== undefined && row.expiresInDays <= 3 && (
					<Chip
						label={`Expires in ${Math.max(row.expiresInDays, 0)}d`}
						size="small"
						color={row.expiresInDays <= 1 ? "error" : "warning"}
						variant="outlined"
						sx={{ height: 18 }}
					/>
				)}
			</Stack>
		);
	}
	if (row.state === "withdrawn") {
		return (
			<Typography variant="caption" color="text.disabled">
				No longer available
				{row.restorableUntil ? ` — restorable until ${format(new Date(row.restorableUntil), "MMM d, yyyy")}` : ""}
			</Typography>
		);
	}
	if (row.state === "erased") {
		return (
			<Stack direction="row" spacing={0.5} sx={{ alignItems: "center" }}>
				<ErrorOutlineIcon sx={{ fontSize: 12, color: "text.disabled" }} />
				<Typography variant="caption" color="text.disabled">
					Permanently deleted
				</Typography>
			</Stack>
		);
	}
	return (
		<Typography variant="caption" color="text.disabled">
			Unavailable
		</Typography>
	);
}
