// The lock label in Messages: "END-TO-END ENCRYPTED", or "ENCRYPTED AT REST" when the chat runs on
// a transport the server can read. Shown under the person's name in the chat header and in the
// conversation's details panel.
import { Chip } from "@mui/material";
import LockOutlinedIcon from "@mui/icons-material/LockOutlined";
import { CHAT_TRANSPORT } from "../../config/api";
import { chatEncryptionLabel } from "../Utils/chatEncryptionLabel";

export function ChatEncryptionChip() {
	return (
		<Chip
			icon={<LockOutlinedIcon sx={{ fontSize: "14px !important" }} />}
			label={chatEncryptionLabel(CHAT_TRANSPORT).chip}
			size="small"
			sx={{
				bgcolor: "background.paper",
				border: "1px solid",
				borderColor: "divider",
				color: "text.disabled",
				fontSize: "0.62rem",
				letterSpacing: "0.06em",
				fontWeight: 600,
			}}
		/>
	);
}
