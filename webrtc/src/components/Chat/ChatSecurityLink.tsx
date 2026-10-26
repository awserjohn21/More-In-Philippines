// "How your chat is protected": a small info icon beside the END-TO-END ENCRYPTED label in
// Messages, next to the connection-details icon. Anyone can open it, whether they signed in with
// their private key or a Nostr extension; it explains the encryption and the extension's
// permission pop-ups.
import { useState } from "react";
import { IconButton, Tooltip } from "@mui/material";
import InfoOutlinedIcon from "@mui/icons-material/InfoOutlined";
import { ChatSecurityDialog } from "./ChatSecurityDialog";

export function ChatSecurityLink() {
	const [open, setOpen] = useState(false);
	return (
		<>
			<Tooltip title="How your chat is protected">
				<IconButton
					size="small"
					onClick={() => setOpen(true)}
					aria-label="How your chat is protected"
					sx={{ ml: 0.5, color: "text.disabled" }}
				>
					<InfoOutlinedIcon sx={{ fontSize: 15 }} />
				</IconButton>
			</Tooltip>
			<ChatSecurityDialog open={open} onClose={() => setOpen(false)} />
		</>
	);
}
