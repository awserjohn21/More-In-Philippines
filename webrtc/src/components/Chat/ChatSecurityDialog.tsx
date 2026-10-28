// "How your chat is protected": opened from the info icon beside the END-TO-END ENCRYPTED label,
// and from "What are these pop-ups?" in the extension notices. Says who can read messages, what
// signing in with a private key means, and, for Nostr extension (nos2x) users, which button to
// click on each permission pop-up (sign kind 30443, decrypt, encrypt, sign kind 13, sign kind
// 24242). The section matching how this person signed in is marked "This is you".
import type { ReactNode } from "react";
import {
	Box,
	Button,
	Chip,
	Dialog,
	DialogActions,
	DialogContent,
	DialogTitle,
	Stack,
	Table,
	TableBody,
	TableCell,
	TableHead,
	TableRow,
	Typography,
} from "@mui/material";
import { getNamespacedAccountInfo } from "../Utils/AuthContext";
import { useProductName } from "../States/BrandingState";

const POPUPS: { asks: string; click: string }[] = [
	{ asks: "sign kind 30443", click: "authorize kind 30443 forever" },
	{ asks: "decrypt", click: "authorize forever" },
	{ asks: "encrypt", click: "authorize forever" },
	{ asks: "sign kind 13", click: "authorize kind 13 forever" },
	{ asks: "sign kind 24242 (files only)", click: "authorize kind 24242 forever" },
];

function Section({ id, title, isYou, children }: { id: string; title: string; isYou: boolean; children: ReactNode }) {
	return (
		<Box component="section" aria-labelledby={id}>
			<Stack direction="row" spacing={1} sx={{ alignItems: "center", mb: 0.5 }}>
				<Typography id={id} variant="subtitle1" component="h3" sx={{ fontWeight: 600 }}>
					{title}
				</Typography>
				{isYou && <Chip label="This is you" size="small" color="primary" variant="outlined" />}
			</Stack>
			<Stack spacing={1}>{children}</Stack>
		</Box>
	);
}

export function ChatSecurityDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
	const productName = useProductName();
	const viaExtension = getNamespacedAccountInfo().signerType === "nip-07";

	return (
		<Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth aria-labelledby="chat-security-title">
			<DialogTitle id="chat-security-title">How your chat is protected</DialogTitle>
			<DialogContent dividers>
				<Stack spacing={2.5}>
					<Section id="chat-security-e2e" title="End-to-end encrypted" isYou={false}>
						<Typography variant="body2">
							Only the people in this chat can read it. Not even {productName}.
						</Typography>
					</Section>

					<Section id="chat-security-key" title="Signed in with your private key" isYou={!viaExtension}>
						<Typography variant="body2" color="text.secondary">
							No pop-ups. Your browser signs for you.
						</Typography>
					</Section>

					<Section id="chat-security-extension" title="Signed in with a Nostr extension (like nos2x)" isYou={viaExtension}>
						<Typography variant="body2" color="text.secondary">
							Your key stays in the extension. On first use, choose "forever" on each pop-up:
						</Typography>
						<Box sx={{ overflowX: "auto" }}>
							<Table size="small" aria-label="Extension pop-ups and what to click">
								<TableHead>
									<TableRow>
										<TableCell>Pop-up</TableCell>
										<TableCell>Click</TableCell>
									</TableRow>
								</TableHead>
								<TableBody>
									{POPUPS.map((p) => (
										<TableRow key={p.asks}>
											<TableCell sx={{ whiteSpace: "nowrap" }}>{p.asks}</TableCell>
											<TableCell sx={{ fontWeight: 600 }}>{p.click}</TableCell>
										</TableRow>
									))}
								</TableBody>
							</Table>
						</Box>
						<Typography variant="caption" color="text.secondary">
							Only for this site. Undo anytime in the extension.
						</Typography>
					</Section>
				</Stack>
			</DialogContent>
			<DialogActions>
				<Button onClick={onClose}>Got it</Button>
			</DialogActions>
		</Dialog>
	);
}
