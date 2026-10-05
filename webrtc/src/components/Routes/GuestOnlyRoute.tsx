import React, { useEffect, useState } from "react";
import { Navigate, useLocation } from "react-router-dom";
import api from "../Utils/apiClient";
import { normalizeWireRole } from "../Utils/AuthContext";

interface GuestOnlyRouteProps {
  children: React.ReactElement;
  fallbackPath?: string;
  /**
   * Per-role destinations for an already-authenticated visitor. Pass `ROLE_HOME` from
   * `Auth/loginPolicy` — the unified login page is reachable by every persona, so a single
   * `fallbackPath` can't say where each of them belongs. Falls back to `fallbackPath` for any
   * role not listed.
   */
  roleFallbacks?: Partial<Record<string, string>>;
}

/** Renders children only if /api/verify_bearer fails; otherwise redirects authenticated users. */
const GuestOnlyRoute: React.FC<GuestOnlyRouteProps> = ({
  children,
  fallbackPath = "/",
  roleFallbacks,
}) => {
  const location = useLocation();
  const [isGuest, setIsGuest] = useState<boolean | null>(null);
  const [role, setRole] = useState<string | null>(null);
  const [approvalStatus, setApprovalStatus] = useState<string | null>(null);

  useEffect(() => {
    api
      .get(`/api/verify_bearer`)
      .then((resp) => {
        setRole(resp?.data?.role ? normalizeWireRole(resp.data.role) : null);
        setApprovalStatus(resp?.data?.approval_status ?? null);
        setIsGuest(false);
      })
      .catch(() => setIsGuest(true));
  }, []);

  if (isGuest === null) {
    return null;
  }

  if (!isGuest) {
    // A lawyer who isn't approved yet (pending/rejected) goes to /profile instead of
    // ROLE_HOME.lawyer ("/admin/dashboard") — that route requires approval, so sending
    // them there would just bounce back here via ProtectedRoute's own approval check,
    // looping. Approved lawyers and every other role fall through to the generic
    // per-role map (`ROLE_HOME`), which is now just one entry per role rather than a
    // hardcoded `lawyer -> /admin/dashboard` special case here.
    const resolvedFallback =
      role === "lawyer" && approvalStatus !== "approved"
        ? "/profile"
        : (role && roleFallbacks?.[role]) ?? fallbackPath;
    return (
      <Navigate
        to={resolvedFallback}
        replace
        state={{ from: location.pathname }}
      />
    );
  }

  return children;
};

export default GuestOnlyRoute;