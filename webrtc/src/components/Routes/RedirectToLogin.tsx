import { Navigate, useLocation } from "react-router-dom";

/**
 * Sends a legacy per-role login path to the unified `/login`.
 *
 * The query string is carried over deliberately: `?redirect=` drives the session-join flow
 * (`Client/Calendar/calendar.tsx`, `Client/Home.tsx`), and dropping it here would silently break
 * "log in to join this session".
 *
 * `replace` keeps the back button clean — a logged-out lawyer bouncing off `/admin/dashboard`
 * takes two hops (`/admin/dashboard` -> `/admin` -> `/login`) and neither should land in history.
 */
const RedirectToLogin = () => {
  const { search } = useLocation();
  return <Navigate to={`/login${search}`} replace />;
};

export default RedirectToLogin;
