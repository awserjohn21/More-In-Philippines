// The other person's npub beside their name in Messages, shortened to its start and end so it never
// crowds the header. Clicking it copies the whole npub and shows "Copied", or "Couldn't copy" when
// the browser blocks the clipboard.
import { useEffect, useRef, useState } from "react";
import { Box, ButtonBase, Tooltip, Typography } from "@mui/material";
import ContentCopyIcon from "@mui/icons-material/ContentCopy";
import CheckIcon from "@mui/icons-material/Check";
import { copyTextToClipboard } from "../Utils/clipboard";
import { shortNpub } from "../Utils/npubDisplay";

const FEEDBACK_MS = 1600;

/** Copy button for a conversation partner's npub, shown beside their name in the chat header. */
export function PeerNpubCopy({ npub, name }: { npub: string; name: string }) {
	const [result, setResult] = useState<"copied" | "failed" | null>(null);
	const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
	useEffect(() => () => clearTimeout(timer.current), []);

	const copy = async () => {
		const ok = await copyTextToClipboard(npub);
		setResult(ok ? "copied" : "failed");
		clearTimeout(timer.current);
		timer.current = setTimeout(() => setResult(null), FEEDBACK_MS);
	};

	return (
		<Box sx={{ display: "inline-flex", alignItems: "center", gap: 1 }}>
			<Tooltip title="Copy npub">
				<ButtonBase
					onClick={() => void copy()}
					aria-label={`Copy ${name}'s npub`}
					sx={{
						gap: 0.5,
						height: 22,
						px: 0.75,
						borderRadius: 1,
						bgcolor: "action.hover",
						color: "text.secondary",
						fontFamily: '"DM Mono", ui-monospace, monospace',
						fontSize: "0.7rem",
						"&:hover": { bgcolor: "action.selected" },
					}}
				>
					{shortNpub(npub)}
					{result === "copied" ? (
						<CheckIcon sx={{ fontSize: 14, color: "success.main" }} />
					) : (
						<ContentCopyIcon sx={{ fontSize: 13 }} />
					)}
				</ButtonBase>
			</Tooltip>
			{result && (
				<Typography role="status" variant="caption" sx={{ color: result === "copied" ? "success.main" : "text.secondary" }}>
					{result === "copied" ? "Copied" : "Couldn't copy"}
				</Typography>
			)}
		</Box>
	);
}
