import { useState } from "react";
import { Button, Card, Typography } from "@mui/material";
import api, { extractApiError } from "../../Utils/apiClient";
import { showAlert } from "../../Utils/AlertContext";

/**
 * Applies this organization to the MoreInLaw directory
 * (`POST /api/host/organization/directory/republish`). Every instance has it; reviewing the Hosts
 * that applied is the maintainer's job, under Organizations. Nothing reports whether an earlier
 * registration was approved, so the status line speaks only for a publish made here.
 */
function DirectoryRegistrationPanel() {
  const [publishing, setPublishing] = useState(false);
  const [sent, setSent] = useState(false);

  const publish = async () => {
    setPublishing(true);
    try {
      await api.post("/api/host/organization/directory/republish");
      setSent(true);
    } catch (err) {
      showAlert(extractApiError(err), "danger");
    } finally {
      setPublishing(false);
    }
  };

  return (
    <Card sx={{ p: 2.5, display: "flex", flexDirection: "column", gap: 1.5 }}>
      <Typography component="h2" sx={{ fontFamily: '"Cormorant Garamond", Georgia, serif', fontSize: "1.45rem" }}>
        MoreInLaw directory
      </Typography>
      <Typography variant="body2" color="text.secondary">
        Apply this organization to the directory. The registration is signed with the Host operator
        key; the maintainer checks that this site answers for it, then approves it.
      </Typography>
      <Typography variant="body2" color="text.secondary">
        The registration carries the logo from Branding and appears in every instance's "All
        organizations" list once its address is proved.
      </Typography>
      {sent && (
        <Typography variant="body2" role="status">
          Registration sent. Waiting for the MoreInLaw maintainer to approve it.
        </Typography>
      )}
      <div>
        <Button
          variant="outlined"
          onClick={publish}
          disabled={publishing}
          sx={{ textTransform: "none", minHeight: 44, px: 2.5 }}
        >
          {publishing ? "Publishing…" : "Publish registration"}
        </Button>
      </div>
    </Card>
  );
}

export default DirectoryRegistrationPanel;
