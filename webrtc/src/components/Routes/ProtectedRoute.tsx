import React from "react";
import { Navigate } from "react-router-dom";

interface ProtectedRouteProps {
  condition: boolean;
  children: React.ReactElement;
  fallbackPath?: string;
}

const ProtectedRoute: React.FC<ProtectedRouteProps> = ({ condition, children, fallbackPath }) => {
  return condition ? children : <Navigate to={fallbackPath || "/login"} replace />;
};

export default ProtectedRoute;
