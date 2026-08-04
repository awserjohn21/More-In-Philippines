import React, { useEffect, useState } from "react";
import { Navigate, useLocation } from "react-router-dom";
import api from "../Utils/apiClient";

interface GuestOnlyRouteProps {
  children: React.ReactElement;
  fallbackPath?: string;
}

/** Renders children only if /api/verify_bearer fails; otherwise redirects authenticated users. */
const GuestOnlyRoute: React.FC<GuestOnlyRouteProps> = ({
  children,
  fallbackPath = "/",
}) => {
  const location = useLocation();
  const [isGuest, setIsGuest] = useState<boolean | null>(null);
  const [role, setRole] = useState<string | null>(null);
  const [approvalStatus, setApprovalStatus] = useState<string | null>(null);

  useEffect(() => {
    api
      .get(`/api/verify_bearer`)
      .then((resp) => {
        setRole(resp?.data?.role ?? null);
        setApprovalStatus(resp?.data?.approval_status ?? null);
        setIsGuest(false);
      })
      .catch(() => setIsGuest(true));
  }, []);

  if (isGuest === null) {
    return null;
  }

  if (!isGuest) {
    // An approved lawyer goes to their dashboard; a lawyer who isn't approved yet
    // (pending/rejected) goes to /profile instead — sending them to /admin/dashboard
    // would just bounce back here via ProtectedRoute's own approval check, looping.
    const isApprovedLawyer = role === "lawyer" && approvalStatus === "approved";
    const resolvedFallback = isApprovedLawyer
      ? "/admin/dashboard"
      : role === "lawyer"
      ? "/profile"
      : fallbackPath;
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