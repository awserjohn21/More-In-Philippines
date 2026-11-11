// Shows a pro bono request's uploaded file (the certificate, a signed declaration) on the page.
// It opened in a new window, which the phone app blocks, so the lawyer approved without seeing it.
import { useEffect, useMemo } from "react";
import { Box, Button, Dialog, DialogActions, DialogContent, IconButton, Typography, useMediaQuery } from "@mui/material";
import { useTheme } from "@mui/material/styles";
import CloseRoundedIcon from "@mui/icons-material/CloseRounded";
import DownloadRoundedIcon from "@mui/icons-material/DownloadRounded";
import { downloadBlob } from "../Utils/downloadFile";
import { useIsEmbedded } from "../../hooks/useAppNavigate";

export type ViewedFile = { blob: Blob; title: string; subtitle: string; fileName: string };

export default function DocumentViewerDialog({ file, onClose }: { file: ViewedFile | null; onClose: () => void }) {
  const theme = useTheme();
  const fullScreen = useMediaQuery(theme.breakpoints.down("sm"));
  const embedded = useIsEmbedded();
  const imageUrl = useMemo(
    () => (file && file.blob.type.startsWith("image/") ? URL.createObjectURL(file.blob) : null),
    [file],
  );
  useEffect(() => () => {
    if (imageUrl) URL.revokeObjectURL(imageUrl);
  }, [imageUrl]);

  return (
    <Dialog open={file !== null} onClose={onClose} fullScreen={fullScreen} fullWidth maxWidth="md">
      <Box sx={{ display: "flex", alignItems: "center", gap: 1, pl: 2.5, pr: 1, py: 1, borderBottom: 1, borderColor: "divider" }}>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography component="h2" noWrap sx={{ fontFamily: '"Cormorant Garamond", Georgia, serif', fontSize: 22, fontWeight: 600 }}>
            {file?.title}
          </Typography>
          <Typography variant="body2" color="text.secondary" noWrap>{file?.subtitle}</Typography>
        </Box>
        <IconButton aria-label="Close" onClick={onClose} sx={{ width: 44, height: 44 }}>
          <CloseRoundedIcon />
        </IconButton>
      </Box>
      <DialogContent sx={{ display: "grid", placeItems: "center", p: 2 }}>
        {imageUrl ? (
          <Box component="img" src={imageUrl} alt={file?.title} sx={{ maxWidth: "100%", maxHeight: fullScreen ? "100%" : "70vh", objectFit: "contain" }} />
        ) : (
          <Typography sx={{ textAlign: "center", maxWidth: 320 }}>
            This file is a PDF, which can't be shown here. Save it to open it.
          </Typography>
        )}
      </DialogContent>
      <DialogActions sx={{ px: 2, pb: 2 }}>
        <Button
          fullWidth={fullScreen}
          variant="outlined"
          startIcon={<DownloadRoundedIcon />}
          onClick={() => file && downloadBlob(file.blob, file.fileName)}
          sx={{ minHeight: 48, textTransform: "none" }}
        >
          {embedded ? "Save to phone" : "Download"}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
