import React, { useEffect, useState } from "react";
import { Navigate, useLocation } from "react-router-dom";
import api from "../Utils/apiClient";

interface ProtectedRouteProps {
  children: React.ReactElement;
  fallbackPath?: string;
  condition?: boolean;
  allowedRoles?: Array<"client" | "lawyer">;
}

/** Renders children only if /api/verify_bearer succeeds; otherwise redirects to fallbackPath with location state. */
const ProtectedRoute: React.FC<ProtectedRouteProps> = ({
  children,
  fallbackPath = "/",
  allowedRoles,
}) => {
  const location = useLocation();
  const [isAuth, setIsAuth] = useState<boolean | null>(null); // null = loading

  /** Verifies Bearer token via API and sets isAuth true/false. */
  useEffect(() => {
    // Verify access using bearer token (in-memory). `api` attaches Authorization header.
    const requestedContext = allowedRoles?.length === 1 ? allowedRoles[0] : undefined;

    api
      .get(`/api/verify_bearer`, {
        headers: requestedContext
          ? { "X-Auth-Context": requestedContext }
          : undefined,
      })
      .then((resp) => {
        const role = resp?.data?.role as "client" | "lawyer" | undefined;
        if (allowedRoles && role && !allowedRoles.includes(role)) {
          setIsAuth(false);
          return;
        }
        setIsAuth(true);
      })
      .catch(() => {
        setIsAuth(false);
      });
  }, [allowedRoles]);

  if (isAuth === null) {
    return null; // or a spinner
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
