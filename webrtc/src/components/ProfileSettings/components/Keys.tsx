import { useState } from "react";
import { Box, Typography, TextField, IconButton } from "@mui/material";
import ContentCopyIcon from "@mui/icons-material/ContentCopy";
import CheckIcon from "@mui/icons-material/Check";

export default function AccountKeys({ npub }: { npub: string }) {
  const [isCopied, setIsCopied] = useState(false);

  const copyToClipboard = () => {
    navigator.clipboard.writeText(npub);
    setIsCopied(true);
    setTimeout(() => setIsCopied(false), 1500);
  };

  return (
    <Box>
      <Box
        sx={{
          borderLeft: "3px solid",
          borderColor: "primary.light",
          pl: 1.5,
          py: 0.75,
          bgcolor: "grey.50",
          borderRadius: "0 4px 4px 0",
          mb: 3,
        }}
      >
        <Typography variant="body2" color="text.secondary">
          Your public key (npub) is your Nostr identity on the network. It is safe to share —
          think of it like an email address. Your private key is never shown here.
        </Typography>
      </Box>

      <Typography
        variant="caption"
        sx={{
          fontWeight: 600,
          textTransform: "uppercase",
          letterSpacing: 0.5,
          color: "text.secondary",
          display: "block",
          mb: 1,
        }}
      >
        Public Key
      </Typography>
      <Box sx={{ display: "flex", gap: 1, alignItems: "center" }}>
        <TextField
          value={npub}
          fullWidth
          size="small"
          slotProps={{
            input: {
              readOnly: true,
              style: { fontFamily: "monospace", fontSize: "0.78rem" },
            },
          }}
        />
        <IconButton
          onClick={copyToClipboard}
          size="small"
          sx={{
            border: "1px solid",
            borderColor: isCopied ? "success.main" : "divider",
            borderRadius: 1,
            px: 1.5,
            flexShrink: 0,
            color: isCopied ? "success.main" : "text.secondary",
            transition: "color 200ms, border-color 200ms",
          }}
        >
          {isCopied ? <CheckIcon fontSize="small" /> : <ContentCopyIcon fontSize="small" />}
        </IconButton>
      </Box>
    </Box>
  );
}
