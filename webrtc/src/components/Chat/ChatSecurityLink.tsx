// "How your chat is protected": a small info icon beside the END-TO-END ENCRYPTED label in
// Messages, next to the connection-details icon, and a text button of the same name in the
// conversation's details panel. Anyone can open it, whether they signed in with their private key
// or a Nostr extension; it explains the encryption and the extension's permission pop-ups.
import { useState } from "react";
import { Button, IconButton, Tooltip } from "@mui/material";
import InfoOutlinedIcon from "@mui/icons-material/InfoOutlined";
import { ChatSecurityDialog } from "./ChatSecurityDialog";

export function ChatSecurityLink({ variant = "icon" }: { variant?: "icon" | "text" }) {
	const [open, setOpen] = useState(false);
	return (
		<>
			{variant === "text" ? (
				<Button
					size="small"
					startIcon={<InfoOutlinedIcon sx={{ fontSize: 16 }} />}
					onClick={() => setOpen(true)}
					sx={{ textTransform: "none", ml: -0.75 }}
				>
					How your chat is protected
				</Button>
			) : (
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
			)}
			<ChatSecurityDialog open={open} onClose={() => setOpen(false)} />
		</>
	);
}
