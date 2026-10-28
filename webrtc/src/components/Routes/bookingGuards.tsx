import ProtectedRoute from './ProtectedRoute';
import BookingPage from '../Client/BookingPage';
import Calendar from '../Client/Calendar/calendar';
import CertificateScreeningPage from '../Screening/CertificateScreeningPage';

// Shared by the route table and by the embed's booking sheet, so a role change here cannot
// leave one of the two letting someone into a page the other refuses.
export const guardedBooking = {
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
};
