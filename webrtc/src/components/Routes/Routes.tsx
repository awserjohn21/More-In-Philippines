import { BrowserRouter as Router, Routes, Route } from 'react-router-dom';
import GuestOnlyRoute from './GuestOnlyRoute';
import RedirectToLogin from './RedirectToLogin';
import UnifiedLogin from '../Auth/UnifiedLogin';
import { ROLE_HOME } from '../Auth/loginPolicy';
import ProtectedRoute from './ProtectedRoute';
import App from '../../App';
import SessionPage from '../SessionPage';
import AdminMain from '../Admin/AdminMain';
import Signup from '../Admin/Auth/signup/signup';
import Verification from '../Admin/Auth/verification/verifcation';
import CSignup from '../Client/Auth/CSignup';
import CGenerateKey from '../Client/Auth/CGenerateKey';
import CHome from '../Client/Home';
import Feed from '../Feed/feed';
import Calendar from '../Client/Calendar/calendar';
import PaymentReturn from '../Client/Calendar/PaymentReturn';
import LawyersPage from '../Client/Lawyers/lawyers';
import LawyerCalendar from '../Admin/Calendar/LawyerCalendar';
import BookingRequestsPage from '../Admin/Calendar/BookingRequestsPage';
import BookingDetailPage from '../Admin/Calendar/BookingDetailPage';
import ApprovalRequests from '../Admin/Approvals/ApprovalRequestsPage';
import Profile from '../ProfileSettings/Profile';
import AccountBadgePage from '../Badge/AccountBadgePage';
import CertificateScreeningPage from '../Screening/CertificateScreeningPage';
import LawyerScreeningQueuePage from '../Screening/LawyerScreeningQueuePage';
import LawyerMessages from '../Admin/Messages/LawyerMessages';
import SuperAdminMain from '../SuperAdmin/SuperAdminMain';
import SuperAdminIndexRedirect from '../SuperAdmin/SuperAdminIndexRedirect';
import LawyerReviewDetail from '../SuperAdmin/LawyerOnboarding/LawyerReviewDetail';
import ScreeningReviewDetail from '../SuperAdmin/IndigencyScreening/ScreeningReviewDetail';
import TabGuard from './TabGuard';
import { HOST_ROUTES, TAB_ELIGIBILITY } from '../SuperAdmin/tabCatalog';
import AcceptInvitePage from '../Auth/AcceptInvitePage';
// import Step1 from '../components/Auth/credsVerification';
// import Step2 from '../components/Auth/idVerification';
// import Step3 from '../components/Auth/faceVerification';


/** Root router: defines all app routes and wraps protected routes with ProtectedRoute. */
function Main() {
  // const { formData } = useLoginState((state) => state);
  return (
    <Router>
      <Routes>
        <Route path="/" element={<App />} />
        <Route path="/session/:room" element={<SessionPage />} />
        <Route
          path="/admin/calendar"
          element={
            <ProtectedRoute fallbackPath='/admin' allowedRoles={["lawyer"]} requireApproved>
              <LawyerCalendar />
            </ProtectedRoute>
          }
        />
        <Route
          path="/admin/bookings"
          element={
            <ProtectedRoute fallbackPath='/admin' allowedRoles={["lawyer"]} requireApproved>
              <BookingRequestsPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/admin/bookings/:id"
          element={
            <ProtectedRoute fallbackPath='/admin' allowedRoles={["lawyer"]} requireApproved>
              <BookingDetailPage />
            </ProtectedRoute>
          }
        />
        {/* No fallbackPath override on GuestOnlyRoute below: it already hardcodes
            /admin/dashboard and /profile for the lawyer cases it actually knows are safe.
            A fallbackPath here would apply to every OTHER authenticated role too (client,
            super_admin, tech_admin, paralegal) and send them at a lawyer-only route that
            immediately bounces them back, causing an /admin <-> /admin/dashboard redirect loop. */}
        <Route
          path='/payment/return'
          element={
            <ProtectedRoute fallbackPath='/login' allowedRoles={["client"]}>
              <PaymentReturn />
            </ProtectedRoute>
          }
        />
        {/* Legacy per-role login paths. Kept as redirects rather than deleted: they are the
            `fallbackPath` of ~13 ProtectedRoute call sites plus tabCatalog/SuperAdminMain, and
            are bookmarked. Retargeting those strings to /login is a separate cleanup. */}
        <Route path="/admin" element={<RedirectToLogin />} />
        <Route
          path="/admin/signup"
          element={<Signup />}
        />
        <Route path='/feed' element={<Feed />} />
        {/* <Route path='/admin' element={<AdminMain />} /> */}
        <Route path='/lawyers/:lawyerId/bookings' element={<Calendar />} />
        <Route path='/lawyers' element={<LawyersPage />} />
        {/* <Route path='/admin/dashboard' element={<AdminMain />} /> */}
        {/* <Route path='/admin/verification' element={<Verification />} /> */}

        <Route
          path="/admin/verification"
          element={
            <ProtectedRoute fallbackPath='/admin' allowedRoles={["lawyer"]}>
              <Verification />
            </ProtectedRoute>
          }
        />
        <Route
          path="/admin/dashboard"
          element={
            <ProtectedRoute fallbackPath='/admin' allowedRoles={["lawyer"]} requireApproved>
              <AdminMain />
            </ProtectedRoute>
          }
        />
        <Route
          path="/admin/profile"
          element={
            <ProtectedRoute fallbackPath='/admin' allowedRoles={["lawyer"]}>
              <Profile />
            </ProtectedRoute>
          }
        />
        <Route
          path="/profile"
          element={
            <ProtectedRoute fallbackPath='/admin' allowedRoles={["client", "lawyer"]}>
              <Profile />
            </ProtectedRoute>
          }
        />

        {/* Account badge — self-scoped; any badged role sees their own badge. No "client"
            here: the end-user badge was removed 2026-07-24 (self-registration vouches for
            nothing), so plain clients have no badge to see. */}
        <Route
          path="/badge"
          element={
            <ProtectedRoute
              fallbackPath='/admin'
              allowedRoles={["lawyer", "super_admin", "paralegal"]}
            >
              <AccountBadgePage />
            </ProtectedRoute>
          }
        />

        <Route
          path="/admin/approvals"
          element={
            <ProtectedRoute fallbackPath='/admin' allowedRoles={["lawyer"]} requireApproved>
              <ApprovalRequests />
            </ProtectedRoute>
          }
        />

        {/* <Route path='/signup/credsverification' element={<Step1 />} />
          <Route path='/signup/idverification' element={<Step2 />} />
          <Route path='/signup/faceverification' element={<Step3 />} /> */}

        <Route
          path='/home'
          element={
            <ProtectedRoute fallbackPath='/login' allowedRoles={["client"]}>
              <CHome />
            </ProtectedRoute>
          }
        />
        <Route
          path='/screening/certificate-indigency'
          element={
            <ProtectedRoute fallbackPath='/login' allowedRoles={["client"]}>
              <CertificateScreeningPage />
            </ProtectedRoute>
          }
        />
        <Route
          path='/lawyer/screening'
          element={
            <ProtectedRoute fallbackPath='/admin' allowedRoles={["lawyer"]} requireApproved>
              <LawyerScreeningQueuePage />
            </ProtectedRoute>
          }
        />
        <Route
          path='/admin/messages'
          element={
            <ProtectedRoute fallbackPath='/admin' allowedRoles={["lawyer"]} requireApproved>
              <LawyerMessages />
            </ProtectedRoute>
          }
        />
        <Route
          path='/login'
          element={
            <GuestOnlyRoute roleFallbacks={ROLE_HOME} fallbackPath='/'>
              <UnifiedLogin />
            </GuestOnlyRoute>
          }
        />
        <Route
          path='/signup'
          element={
            <GuestOnlyRoute fallbackPath='/home'>
              <CSignup />
            </GuestOnlyRoute>
          }
        />
        <Route path='/generatekey' element={<CGenerateKey />} />

        {/* Host Dashboard shell — shared by Super Admin and Paralegal.
            `persona_tab_permissions` is now a REAL authorization boundary, bounded by the
            `TAB_ELIGIBILITY` ceiling (see tabCatalog.tsx) — `allowedRoles` below is the ceiling
            (coarse defense-in-depth), and SuperAdminMain itself gates the pane against the
            live matrix (the fine-grained, Host-configurable check), so the two can't drift.

            The `/superadmin/*` path prefix and the `"super_admin"` role string below are both
            frozen wire values, kept even though the product/UI term is "Host" — see
            webrtc/docs/Change-Code-docs.md ("Super Admin vs Host"). */}
        <Route path='/superadmin/login' element={<RedirectToLogin />} />
        <Route
          path='/superadmin'
          element={
            <ProtectedRoute
              fallbackPath='/superadmin/login'
              allowedRoles={["super_admin", "paralegal"]}
            >
              <SuperAdminIndexRedirect />
            </ProtectedRoute>
          }
        />
        {HOST_ROUTES.map(({ path, tabKey, fallbackPath }) => (
          <Route
            key={path}
            path={path}
            element={
              <ProtectedRoute fallbackPath={fallbackPath} allowedRoles={[...TAB_ELIGIBILITY[tabKey]]}>
                <SuperAdminMain />
              </ProtectedRoute>
            }
          />
        ))}
        <Route
          path='/superadmin/lawyers/:npub'
          element={
            <ProtectedRoute fallbackPath='/superadmin/login' allowedRoles={[...TAB_ELIGIBILITY.lawyers]}>
              <TabGuard tabKey='lawyers'>
                <LawyerReviewDetail />
              </TabGuard>
            </ProtectedRoute>
          }
        />
        <Route
          path='/superadmin/screenings/:id'
          element={
            <ProtectedRoute fallbackPath='/superadmin/login' allowedRoles={[...TAB_ELIGIBILITY.certifications]}>
              <TabGuard tabKey='certifications'>
                <ScreeningReviewDetail />
              </TabGuard>
            </ProtectedRoute>
          }
        />
        {/* Tech Admin role was removed (issue #272 / AD-100); every converted account is now a
            paralegal on the same Host Dashboard shell. Kept as a redirect for one release so a
            bookmarked `/techadmin/login` doesn't 404. */}
        <Route path='/techadmin/login' element={<RedirectToLogin />} />

        {/* Paralegal — invite-only, no self-signup */}
        <Route path='/paralegal/login' element={<RedirectToLogin />} />

        {/* Admin-provisioned account invites (Paralegal) */}
        <Route path='/accept-invite' element={<AcceptInvitePage />} />

      </Routes>
    </Router>
  );
}

export default Main;


