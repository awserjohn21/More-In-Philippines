import { lazy, Suspense } from 'react';
import { BrowserRouter as Router, Routes, Route } from 'react-router-dom';
import GuestOnlyRoute from './GuestOnlyRoute';
import ProtectedRoute from './ProtectedRoute';
import App from '../../App';
import SessionPage from '../SessionPage';
import Login from '../Admin/Auth/login';
import AdminMain from '../Admin/AdminMain';
import Signup from '../Admin/Auth/signup/signup';
import Verification from '../Admin/Auth/verification/verifcation';
import CLogin from '../Client/Auth/CLogin';
import CSignup from '../Client/Auth/CSignup';
import CGenerateKey from '../Client/Auth/CGenerateKey';
import CHome from '../Client/Home';
import ConsultationsPage from '../Client/Consultations';
import BookingPage from '../Client/BookingPage';
import Feed from '../Feed/feed';
import Calendar from '../Client/Calendar/calendar';
import PaymentReturn from '../Client/Calendar/PaymentReturn';
import LawyersPage from '../Client/Lawyers/lawyers';
import LawyerCalendar from '../Admin/Calendar/LawyerCalendar';
import BookingRequestsPage from '../Admin/Calendar/BookingRequestsPage';
import BookingDetailPage from '../Admin/Calendar/BookingDetailPage';
import ApprovalRequests from '../Admin/Approvals/ApprovalRequestsPage';
import BugReportPage from '../Admin/BugReporting/BugReportPage';
import Profile from '../ProfileSettings/Profile';
import CertificateScreeningPage from '../Screening/CertificateScreeningPage';
import LawyerScreeningQueuePage from '../Screening/LawyerScreeningQueuePage';
import LawyerMessages from '../Admin/Messages/LawyerMessages';
import ClientsPage from '../Admin/Clients/ClientsPage';
import CounselPage from '../Admin/Counsel/CounselPage';
import GainPage from '../Admin/Gain/GainPage';
import SuperAdminLogin from '../SuperAdmin/Auth/SuperAdminLogin';
import SuperAdminMain from '../SuperAdmin/SuperAdminMain';
import LawyerReviewDetail from '../SuperAdmin/LawyerOnboarding/LawyerReviewDetail';
import ScreeningReviewDetail from '../SuperAdmin/IndigencyScreening/ScreeningReviewDetail';
import DebugCreateTicket from '../SuperAdmin/DebugTools/DebugCreateTicket';
import TechAdminLogin from '../TechAdmin/Auth/TechAdminLogin';
import TechAdminDashboard from '../TechAdmin/TechAdminDashboard';
import ParalegalLogin from '../Paralegal/Auth/ParalegalLogin';
import AcceptInvitePage from '../Auth/AcceptInvitePage';
const Placeholder = lazy(() => import('../Misc/Placeholder'));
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
        <Route
          path="/admin"
          element={
            <GuestOnlyRoute fallbackPath='/admin/dashboard'>
              <Login />
            </GuestOnlyRoute>
          }
        />
        <Route
          path="/admin/signup"
          element={<Signup />}
        />
        <Route path='/feed' element={<Feed />} />
        {/* <Route path='/admin' element={<AdminMain />} /> */}
        <Route
          path='/lawyers/:lawyerId/bookings'
          element={
            <ProtectedRoute fallbackPath='/login' allowedRoles={["client"]}>
              <Calendar />
            </ProtectedRoute>
          }
        />
        <Route path='/payment/return' element={
          <ProtectedRoute fallbackPath='/login' allowedRoles={["client"]}>
            <PaymentReturn />
          </ProtectedRoute>
        }
/>
        {/* Public — the only unguarded lawyer-facing page, for pre-login browsing
            (location filters, "Near You"). Linked from the landing page nav. */}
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

        <Route
          path="/admin/approvals"
          element={
            <ProtectedRoute fallbackPath='/admin' allowedRoles={["lawyer"]} requireApproved>
              <ApprovalRequests />
            </ProtectedRoute>
          }
        />

        <Route
          path="/admin/bug-report"
          element={
            <ProtectedRoute fallbackPath='/admin' allowedRoles={["lawyer"]} requireApproved>
              <BugReportPage />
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
          path='/consultations'
          element={
            <ProtectedRoute fallbackPath='/login' allowedRoles={["client"]}>
              <ConsultationsPage />
            </ProtectedRoute>
          }
        />
        <Route
          path='/book/:lawyerId'
          element={
            <ProtectedRoute fallbackPath='/login' allowedRoles={["client", "lawyer"]}>
              <BookingPage />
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
          path='/admin/clients'
          element={
            <ProtectedRoute fallbackPath='/admin' allowedRoles={["lawyer"]}>
              <ClientsPage />
            </ProtectedRoute>
          }
        />
        <Route
          path='/admin/counsel'
          element={
            <ProtectedRoute fallbackPath='/admin' allowedRoles={["lawyer"]}>
              <CounselPage />
            </ProtectedRoute>
          }
        />
        <Route
          path='/admin/gain'
          element={
            <ProtectedRoute fallbackPath='/admin' allowedRoles={["lawyer"]}>
              <GainPage />
            </ProtectedRoute>
          }
        />
        <Route
          path='/login'
          element={
            <GuestOnlyRoute fallbackPath='/home'>
              <CLogin />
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
        <Route
          path='/misc'
          element={
            <Suspense fallback={null}>
              <Placeholder />
            </Suspense>
          }
        />

        {/* Host Dashboard shell — shared by Super Admin, Tech Admin, and Paralegal.
            Tab visibility per role is Host-configurable at runtime (tab_permissions);
            route access here is the outer gate, backend guards are the real boundary. */}
        <Route path='/superadmin/login' element={<SuperAdminLogin />} />
        <Route
          path='/superadmin/lawyers'
          element={
            <ProtectedRoute fallbackPath='/superadmin/login' allowedRoles={["super_admin", "paralegal"]}>
              <SuperAdminMain />
            </ProtectedRoute>
          }
        />
        <Route
          path='/superadmin/lawyers/:npub'
          element={
            <ProtectedRoute fallbackPath='/superadmin/login' allowedRoles={["super_admin", "paralegal"]}>
              <LawyerReviewDetail />
            </ProtectedRoute>
          }
        />
        <Route
          path='/superadmin/screenings'
          element={
            <ProtectedRoute fallbackPath='/superadmin/login' allowedRoles={["super_admin", "paralegal"]}>
              <SuperAdminMain />
            </ProtectedRoute>
          }
        />
        <Route
          path='/superadmin/screenings/:id'
          element={
            <ProtectedRoute fallbackPath='/superadmin/login' allowedRoles={["super_admin", "paralegal"]}>
              <ScreeningReviewDetail />
            </ProtectedRoute>
          }
        />
        <Route
          path='/superadmin/debug-create-ticket'
          element={
            <ProtectedRoute fallbackPath='/superadmin/login' allowedRoles={["super_admin"]}>
              <DebugCreateTicket />
            </ProtectedRoute>
          }
        />
        <Route
          path='/superadmin/tickets'
          element={
            <ProtectedRoute fallbackPath='/superadmin/login' allowedRoles={["super_admin", "tech_admin"]}>
              <SuperAdminMain />
            </ProtectedRoute>
          }
        />
        <Route
          path='/superadmin/schedule'
          element={
            <ProtectedRoute fallbackPath='/superadmin/login' allowedRoles={["super_admin", "paralegal"]}>
              <SuperAdminMain />
            </ProtectedRoute>
          }
        />
        <Route
          path='/superadmin/accounts'
          element={
            <ProtectedRoute fallbackPath='/superadmin/login' allowedRoles={["super_admin"]}>
              <SuperAdminMain />
            </ProtectedRoute>
          }
        />
        <Route
          path='/superadmin/logs'
          element={
            <ProtectedRoute fallbackPath='/superadmin/login' allowedRoles={["super_admin", "tech_admin"]}>
              <SuperAdminMain />
            </ProtectedRoute>
          }
        />
        <Route
          path='/superadmin/permissions'
          element={
            <ProtectedRoute fallbackPath='/superadmin/login' allowedRoles={["super_admin"]}>
              <SuperAdminMain />
            </ProtectedRoute>
          }
        />
        <Route
          path='/techadmin/calendar'
          element={
            <ProtectedRoute fallbackPath='/techadmin/login' allowedRoles={["tech_admin", "super_admin"]}>
              <SuperAdminMain />
            </ProtectedRoute>
          }
        />

        {/* Tech Admin */}
        <Route path='/techadmin/login' element={<TechAdminLogin />} />
        <Route
          path='/techadmin/dashboard'
          element={
            <ProtectedRoute fallbackPath='/techadmin/login' allowedRoles={["tech_admin"]}>
              <TechAdminDashboard />
            </ProtectedRoute>
          }
        />

        {/* Paralegal — invite-only, no self-signup */}
        <Route path='/paralegal/login' element={<ParalegalLogin />} />

        {/* Admin-provisioned account invites (Tech Admin / Paralegal) */}
        <Route path='/accept-invite' element={<AcceptInvitePage />} />

      </Routes>
    </Router>
  );
}

export default Main;


