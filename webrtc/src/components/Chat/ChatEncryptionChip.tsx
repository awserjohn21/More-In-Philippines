// The lock label in Messages: "End-to-end encrypted", or "Encrypted at rest" when the server can
// read the chat. This runs when the user opens a conversation or its details panel. If it shows
// the wrong wording, users report their chat claiming more or less protection than it has.
import { Box, Typography } from "@mui/material";
import LockOutlinedIcon from "@mui/icons-material/LockOutlined";
import { CHAT_TRANSPORT } from "../../config/api";
import { chatEncryptionLabel } from "../Utils/chatEncryptionLabel";

export function ChatEncryptionChip() {
	return (
		<Box sx={{ display: "inline-flex", alignItems: "center", gap: 0.5, color: "text.secondary" }}>
			<LockOutlinedIcon sx={{ fontSize: 13 }} />
			<Typography component="span" sx={{ fontSize: 12, lineHeight: 1.4 }}>
				{chatEncryptionLabel(CHAT_TRANSPORT).phrase}
			</Typography>
		</Box>
	);
}
