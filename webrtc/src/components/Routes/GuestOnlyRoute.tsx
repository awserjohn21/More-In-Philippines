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

  useEffect(() => {
    api
      .get(`/api/verify_bearer`)
      .then((resp) => {
        setRole(resp?.data?.role ?? null);
        setIsGuest(false);
      })
      .catch(() => setIsGuest(true));
  }, []);

  if (isGuest === null) {
    return null;
  }

  if (!isGuest) {
    const resolvedFallback = role === "lawyer" ? "/admin/dashboard" : fallbackPath;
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