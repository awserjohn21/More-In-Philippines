// The panel the folder icon opens beside a Messages conversation on a wide screen: the
// conversation's files (the same list as the Files drawer, with restore, save and filters) and how
// the chat is protected. The X or the folder icon hides it again. On narrower screens the folder
// opens the Files drawer instead.
import { Box, IconButton, Stack, Tooltip, Typography } from "@mui/material";
import CloseIcon from "@mui/icons-material/Close";
import RefreshIcon from "@mui/icons-material/Refresh";
import { CHAT_TRANSPORT } from "../../config/api";
import type { ArchiveRow } from "../Utils/attachmentArchive";
import { chatEncryptionLabel } from "../Utils/chatEncryptionLabel";
import { AttachmentArchiveList } from "./AttachmentArchivePanel";
import { ChatEncryptionChip } from "./ChatEncryptionChip";
import { ChatSecurityLink } from "./ChatSecurityLink";
import { CHAT_HEADER_MIN_HEIGHT } from "./chatLayout";

interface ConversationDetailsPanelProps {
	conversationName: string;
	onClose: () => void;
	rows: ArchiveRow[];
	loading: boolean;
	error: string | null;
	onRefresh: () => Promise<void>;
	decryptAttachment: (imetaTagJson: string, ciphertext: Uint8Array) => Promise<Uint8Array>;
}

const SECTION_TITLE_SX = { fontWeight: 600, textTransform: "uppercase", letterSpacing: 0.5, color: "text.secondary" } as const;

/** Files and security for the open conversation, docked to the right of the chat. */
export function ConversationDetailsPanel({
	conversationName,
	onClose,
	rows,
	loading,
	error,
	onRefresh,
	decryptAttachment,
}: ConversationDetailsPanelProps) {
	return (
		<Box
			component="aside"
			aria-label="Files and details"
			sx={{
				width: 380,
				flexShrink: 0,
				display: "flex",
				flexDirection: "column",
				overflowY: "auto",
				borderLeft: "1px solid",
				borderColor: "divider",
				bgcolor: "background.paper",
			}}
		>
			<Stack
				direction="row"
				sx={{
					alignItems: "center",
					minHeight: CHAT_HEADER_MIN_HEIGHT,
					boxSizing: "border-box",
					px: 2,
					py: 1,
					borderBottom: "1px solid",
					borderColor: "divider",
				}}
			>
				<Box sx={{ flex: 1, minWidth: 0 }}>
					<Typography variant="subtitle1" sx={{ fontWeight: 700 }} noWrap>
						Details
					</Typography>
					<Typography variant="caption" component="p" color="text.secondary" noWrap>
						{conversationName}
					</Typography>
				</Box>
				<IconButton size="small" onClick={onClose} aria-label="Close details">
					<CloseIcon fontSize="small" />
				</IconButton>
			</Stack>

			<Box component="section" aria-label="Files" sx={{ borderBottom: "1px solid", borderColor: "divider" }}>
				<Stack direction="row" sx={{ alignItems: "center", px: 2.5, pt: 1.5, pb: 0.5 }}>
					<Typography variant="caption" sx={{ ...SECTION_TITLE_SX, flex: 1 }}>
						Files
					</Typography>
					<Tooltip title="Refresh">
						<span>
							<IconButton size="small" onClick={() => void onRefresh()} disabled={loading} aria-label="Refresh files">
								<RefreshIcon fontSize="small" />
							</IconButton>
						</span>
					</Tooltip>
				</Stack>
				<AttachmentArchiveList
					rows={rows}
					loading={loading}
					error={error}
					onRefresh={onRefresh}
					decryptAttachment={decryptAttachment}
				/>
			</Box>

			<Box
				component="section"
				aria-label="Security"
				sx={{ display: "flex", flexDirection: "column", alignItems: "flex-start", gap: 1, px: 2.5, py: 2 }}
			>
				<Typography variant="caption" sx={SECTION_TITLE_SX}>
					Security
				</Typography>
				<ChatEncryptionChip />
				<Typography variant="body2" color="text.secondary">
					{chatEncryptionLabel(CHAT_TRANSPORT).caption}
				</Typography>
				{CHAT_TRANSPORT === "mls" && <ChatSecurityLink variant="text" />}
			</Box>
		</Box>
	);
}
