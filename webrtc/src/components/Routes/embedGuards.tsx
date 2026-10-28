import ProtectedRoute from './ProtectedRoute';
import BookingPage from '../Client/BookingPage';
import Calendar from '../Client/Calendar/calendar';
import CertificateScreeningPage from '../Screening/CertificateScreeningPage';
import BookingDetailPage from '../Admin/Calendar/BookingDetailPage';
import LawyerCalendar from '../Admin/Calendar/LawyerCalendar';
import Profile from '../ProfileSettings/Profile';

// Shared by the route table and by the embed's sheet, so a role change here cannot leave one
// of the two letting someone into a page the other refuses.
export const guardedEmbedPages = {
  lawyerBookings: (
    <ProtectedRoute fallbackPath='/login' allowedRoles={["client"]}>
      <Calendar />
    </ProtectedRoute>
  ),
  book: (
    <ProtectedRoute fallbackPath='/login' allowedRoles={["client", "lawyer"]}>
      <BookingPage />
    </ProtectedRoute>
  ),
  certificate: (
    <ProtectedRoute fallbackPath='/login' allowedRoles={["client"]}>
      <CertificateScreeningPage />
    </ProtectedRoute>
  ),
  bookingDetail: (
    <ProtectedRoute fallbackPath='/admin' allowedRoles={["lawyer"]} requireApproved>
      <BookingDetailPage />
    </ProtectedRoute>
  ),
  adminCalendar: (
    <ProtectedRoute fallbackPath='/admin' allowedRoles={["lawyer"]} requireApproved>
      <LawyerCalendar />
    </ProtectedRoute>
  ),
  profile: (
    <ProtectedRoute fallbackPath='/admin' allowedRoles={["client", "lawyer"]}>
      <Profile />
    </ProtectedRoute>
  ),
};
