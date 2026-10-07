import { Container, Paper } from "@mui/material";
import PublicNav from "../Misc/PublicNav";
import PrivacyNoticeContent from "./PrivacyNoticeContent";

/**
 * The privacy notice as a standalone page at `/privacy`.
 *
 * Kept even though the consent banner now opens the same text in a dialog: a privacy notice
 * needs a stable, linkable, bookmarkable URL — for regulators, for anyone citing it, and for
 * someone who wants to read it without first triggering a banner. The dialog is an additional
 * surface, not a replacement.
 *
 * All the content lives in `PrivacyNoticeContent` so the two surfaces cannot disagree. This
 * file is only page chrome; `PublicNav` is here rather than there because it calls
 * `useNavigate`, and the dialog renders outside any router.
 */
export default function PrivacyNotice() {
  return (
    <>
      <PublicNav />
      <Container maxWidth="md" sx={{ py: { xs: 4, md: 6 } }}>
        <Paper variant="outlined" sx={{ p: { xs: 2.5, md: 4 }, borderRadius: 2 }}>
          <PrivacyNoticeContent />
        </Paper>
      </Container>
    </>
  );
}
