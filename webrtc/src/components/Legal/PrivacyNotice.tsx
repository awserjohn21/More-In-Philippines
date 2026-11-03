import PublicPageShell from "../Landing/PublicPageShell";
import { useProductName } from "../States/BrandingState";
import PrivacyNoticeContent from "./PrivacyNoticeContent";

/**
 * The privacy notice as a standalone page at `/privacy`.
 *
 * A privacy notice needs a stable, linkable, bookmarkable URL — for regulators and for anyone
 * citing it.
 *
 * All the content lives in `PrivacyNoticeContent` so the two surfaces cannot disagree. This
 * file is only page chrome; the shell (with `PublicNav`) is here rather than there because it
 * calls `useNavigate`, and the dialog renders outside any router.
 */
export default function PrivacyNotice() {
  const productName = useProductName();
  return (
    <PublicPageShell
      eyebrow="Legal"
      title="Privacy Notice"
      subtitle={`How ${productName} handles your personal information.`}
    >
      <PrivacyNoticeContent heading={false} />
    </PublicPageShell>
  );
}
