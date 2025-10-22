import React from "react";
import { Navigate } from "react-router-dom";

interface ProtectedRouteProps {
  condition: boolean;
  children: React.ReactElement;
}

const ProtectedRoute: React.FC<ProtectedRouteProps> = ({ condition, children }) => {
  return condition ? children : <Navigate to="/login" replace />;
};

export default ProtectedRoute;
