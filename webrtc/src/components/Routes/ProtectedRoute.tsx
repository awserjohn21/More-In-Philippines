import React, { useEffect, useState } from "react";
import { Navigate, useLocation } from "react-router-dom";
import api from "../Utils/apiClient";
import { getActiveAuthContext } from "../Utils/AuthContext";
import { silentSuperAdminLogin } from "../Utils/superAdminSilentAuth";
import { silentTechAdminLogin } from "../Utils/techAdminSilentAuth";
import { silentParalegalLogin } from "../Utils/paralegalSilentAuth";
import { useTokenState } from "../States/AuthStates";

interface ProtectedRouteProps {
  children: React.ReactElement;
  fallbackPath?: string;
  condition?: boolean;
  allowedRoles?: Array<"client" | "lawyer" | "super_admin" | "tech_admin" | "paralegal">;
  /** When true, a "lawyer" role also requires Super Admin approval (fresh from the DB, not the JWT). */
  requireApproved?: boolean;
}

/** Renders children only if /api/verify_bearer succeeds; otherwise redirects to fallbackPath with location state. */
const ProtectedRoute: React.FC<ProtectedRouteProps> = ({
  children,
  fallbackPath = "/",
  allowedRoles,
  requireApproved,
}) => {
  const location = useLocation();
  const [isAuth, setIsAuth] = useState<boolean | null>(null);
  const { setAccessToken, setNpub } = useTokenState((state) => state);

  useEffect(() => {
    let cancelled = false;

    const verify = async () => {
      const requestedContext = allowedRoles?.length === 1 ? allowedRoles[0] : undefined;

      try {
        const resp = await api.get("/api/verify_bearer", {
          headers: requestedContext ? { "X-Auth-Context": requestedContext } : undefined,
        });
        if (cancelled) return;
        const role = resp?.data?.role as
          | "client"
          | "lawyer"
          | "super_admin"
          | "tech_admin"
          | "paralegal"
          | undefined;
        if (allowedRoles && role && !allowedRoles.includes(role)) {
          setIsAuth(false);
          return;
        }
        if (requireApproved && role === "lawyer" && resp?.data?.approval_status !== "approved") {
          setIsAuth(false);
          return;
        }
        setIsAuth(true);
      } catch {
        if (cancelled) return;
        // For super_admin/tech_admin/paralegal: attempt silent re-auth using stored nsec
        // before giving up.
        const activeContext = getActiveAuthContext();
        if (
          activeContext === "super_admin" ||
          activeContext === "tech_admin" ||
          activeContext === "paralegal"
        ) {
          const result =
            activeContext === "super_admin"
              ? await silentSuperAdminLogin()
              : activeContext === "tech_admin"
              ? await silentTechAdminLogin()
              : await silentParalegalLogin();
          if (cancelled) return;
          if (result && result.approval_status !== "rejected") {
            setAccessToken(result.token);
            setNpub(result.npub);
            setIsAuth(true);
            return;
          }
        }
        setIsAuth(false);
      }
    };

    verify();
    return () => { cancelled = true; };
  }, [allowedRoles, requireApproved, setAccessToken, setNpub]);

  if (isAuth === null) {
    return null;
  }

  if (!isAuth) {
    return (
      <Navigate
        to={fallbackPath}
        replace
        state={{ from: location.pathname }}
      />
    );
  }

  return children;
};

export default ProtectedRoute;
