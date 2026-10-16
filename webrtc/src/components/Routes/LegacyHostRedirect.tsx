import { Navigate, useLocation } from "react-router-dom";

/**
 * Sends a bookmarked `/superadmin/...` Host Dashboard URL to the same place under `/host`.
 *
 * The sub-path, query string and hash are all carried over: a Host who bookmarked a specific
 * lawyer review (`/superadmin/lawyers/<npub>`) must land on that review, not the dashboard root.
 */
const LegacyHostRedirect = () => {
  const { pathname, search, hash } = useLocation();
  const target = pathname.replace(/^\/superadmin/, "/host");
  return <Navigate to={`${target}${search}${hash}`} replace />;
};

export default LegacyHostRedirect;
