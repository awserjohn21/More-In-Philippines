import React, { useEffect, useState } from "react";
import { Navigate, useLocation } from "react-router-dom";
import axios from "axios";
import { API_URL } from "../../config/api";

interface ProtectedRouteProps {
  children: React.ReactElement;
  fallbackPath?: string;
  condition?: boolean;
}

const ProtectedRoute: React.FC<ProtectedRouteProps> = ({
  children,
  fallbackPath = "/",
}) => {
  const location = useLocation();
  const [isAuth, setIsAuth] = useState<boolean | null>(null); // null = loading

  useEffect(() => {
    // Call backend to verify HttpOnly JWT
    axios
      .get(`${API_URL}/api/verify`, { withCredentials: true }) // 🔥 important
      .then(() => setIsAuth(true))
      .catch(() => setIsAuth(false));
  }, []);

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
