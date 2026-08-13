import { lazy, Suspense } from 'react';
import { BrowserRouter as Router, Routes, Route, Outlet, useLocation } from 'react-router-dom';
import GuestOnlyRoute from './GuestOnlyRoute';
import RedirectToLogin from './RedirectToLogin';
import UnifiedLogin from '../Auth/UnifiedLogin';
import { ROLE_HOME } from '../Auth/loginPolicy';
import ProtectedRoute from './ProtectedRoute';
import AuthenticatedThemeProvider from './AuthenticatedThemeProvider';
import App from '../../App';
import SessionPage from '../SessionPage';
import AdminMain from '../Admin/AdminMain';
import Signup from '../Admin/Auth/signup/signup';
import Verification from '../Admin/Auth/verification/verifcation';
import CSignup from '../Client/Auth/CSignup';
import CGenerateKey from '../Client/Auth/CGenerateKey';
import CHome from '../Client/Home';
import ConsultationsPage from '../Client/Consultations';
import ClientMessages from '../Client/ClientMessages';
import BookingPage from '../Client/BookingPage';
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
import TechAdminDashboard from '../TechAdmin/TechAdminDashboard';
import ClientsPage from '../Admin/Clients/ClientsPage';
import CounselPage from '../Admin/Counsel/CounselPage';
import GainPage from '../Admin/Gain/GainPage';
import SuperAdminMain from '../SuperAdmin/SuperAdminMain';
import SuperAdminIndexRedirect from '../SuperAdmin/SuperAdminIndexRedirect';
import LawyerReviewDetail from '../SuperAdmin/LawyerOnboarding/LawyerReviewDetail';
import ScreeningReviewDetail from '../SuperAdmin/IndigencyScreening/ScreeningReviewDetail';
import TabGuard from './TabGuard';
import { HOST_ROUTES, TAB_ELIGIBILITY } from '../SuperAdmin/tabCatalog';
import AcceptInvitePage from '../Auth/AcceptInvitePage';
import AppTopBar, { type ClientTab } from '../Client/AppTopBar';
import LawyerTopBar, { type LawyerTab } from '../Admin/LawyerTopBar';
const Placeholder = lazy(() => import('../Misc/Placeholder'));
// import Step1 from '../components/Auth/credsVerification';
// import Step2 from '../components/Auth/idVerification';
// import Step3 from '../components/Auth/faceVerification';

/**
 * Persistent layout for every Client View tab page (Dashboard/Consultations/
 * Profile) — mounts `AppTopBar` ONCE so it survives navigation between tabs,
 * instead of each page mounting its own fresh instance. This is what makes a
 * real sliding tab-indicator animation possible (a fresh mount per page can
 * only ever render already in its final state, never animate into it), and
 * as a side effect stops the display-name fetch from re-running on every
 * single tab click. `activeTab` is derived from the URL here since a layout
 * route wrapping multiple children has no natural way to receive a per-child
 * prop — individual tab pages no longer specify their own `activeTab`.
 */
function ClientLayout() {
  const location = useLocation();
  const activeTab: ClientTab = location.pathname.startsWith('/messages')
    ? 'messages'
    : location.pathname.startsWith('/consultations')
    ? 'consultations'
    : 'home';
  return (
    <>
      <AppTopBar activeTab={activeTab} />
      <Outlet />
    </>
  );
}

/**
 * Same persistent-layout treatment for the Lawyer View's 6 folder tabs, plus
 * `/admin/profile` (reachable only via the top bar's own avatar menu, not one
 * of the 6 folder tabs — `activeTab` resolves to `null` there, so no tab
 * shows as selected, matching how Profile behaved before this refactor: no
 * tab was ever highlighted for it since it wasn't part of the tab strip).
 */
function LawyerLayout() {
  const location = useLocation();
  const activeTab: LawyerTab | null = location.pathname.startsWith('/admin/calendar')
    ? 'schedule'
    : location.pathname.startsWith('/admin/clients')
    ? 'clients'
    : location.pathname.startsWith('/admin/messages')
    ? 'chat'
    : location.pathname.startsWith('/admin/counsel')
    ? 'counsel'
    : location.pathname.startsWith('/admin/gain')
    ? 'gain'
    : location.pathname.startsWith('/admin/dashboard')
    ? 'home'
    : null;
  return (
    <>
      <LawyerTopBar activeTab={activeTab} />
      <Outlet />
    </>
  );
}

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
        <Route
          path='/misc'
          element={
            <Suspense fallback={null}>
              <Placeholder />
            </Suspense>
          }
        />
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

        {/* Every authenticated route lives under this layout route so the
            mode-aware theme + CssBaseline (previously supplied inline by
            ProtectedRoute) still applies — see AuthenticatedThemeProvider's
            own doc comment for why that concern moved here. */}
        <Route element={<AuthenticatedThemeProvider />}>

          {/* Client View tab pages — persistent AppTopBar via ClientLayout. */}
          <Route element={<ClientLayout />}>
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
              path='/messages'
              element={
                <ProtectedRoute fallbackPath='/login' allowedRoles={["client"]}>
                  <ClientMessages />
                </ProtectedRoute>
              }
            />
          </Route>

          {/* Profile route — accessible by both client and lawyer via avatar menu,
              not a tab in the top bar. */}
          <Route
            path="/profile"
            element={
              <ProtectedRoute fallbackPath='/admin' allowedRoles={["client", "lawyer"]}>
                <Profile />
              </ProtectedRoute>
            }
          />

          {/* Lawyer View tab pages — persistent LawyerTopBar via LawyerLayout. */}
          <Route element={<LawyerLayout />}>
            <Route
              path="/admin/dashboard"
              element={
                <ProtectedRoute fallbackPath='/admin' allowedRoles={["lawyer"]} requireApproved>
                  <AdminMain />
                </ProtectedRoute>
              }
            />
            <Route
              path="/admin/calendar"
              element={
                <ProtectedRoute fallbackPath='/admin' allowedRoles={["lawyer"]} requireApproved>
                  <LawyerCalendar />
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
              path='/admin/messages'
              element={
                <ProtectedRoute fallbackPath='/admin' allowedRoles={["lawyer"]} requireApproved>
                  <LawyerMessages />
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
              path="/admin/profile"
              element={
                <ProtectedRoute fallbackPath='/admin' allowedRoles={["lawyer"]}>
                  <Profile />
                </ProtectedRoute>
              }
            />
          </Route>

          {/* Every other authenticated route — no tab-bar layout, unchanged
              from before this refactor beyond gaining the theme via the
              AuthenticatedThemeProvider ancestor above. */}
          <Route
            path="/admin/bookings"
            element={
              <ProtectedRoute fallbackPath='/admin' allowedRoles={["lawyer"]} requireApproved>
                <BookingRequestsPage />
              </ProtectedRoute>
            }
          />
          {/* Booking detail — added on main after this layout refactor was written,
              so the rebase left it orphaned; re-homed here beside its sibling. */}
          <Route
            path="/admin/bookings/:id"
            element={
              <ProtectedRoute fallbackPath='/admin' allowedRoles={["lawyer"]} requireApproved>
                <BookingDetailPage />
              </ProtectedRoute>
            }
          />
          <Route
            path='/lawyers/:lawyerId/bookings'
            element={
              <ProtectedRoute fallbackPath='/login' allowedRoles={["client"]}>
                <Calendar />
              </ProtectedRoute>
            }
          />
          {/* Payment return target — same story as /admin/bookings/:id above. */}
          <Route
            path='/payment/return'
            element={
              <ProtectedRoute fallbackPath='/login' allowedRoles={["client"]}>
                <PaymentReturn />
              </ProtectedRoute>
            }
          />
          <Route
            path="/admin/verification"
            element={
              <ProtectedRoute fallbackPath='/admin' allowedRoles={["lawyer"]}>
                <Verification />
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

          {/* Host Dashboard shell — shared by Super Admin, Tech Admin, and Paralegal.
              Tab visibility per role is Host-configurable at runtime (tab_permissions);
              route access here is the outer gate, backend guards are the real boundary. */}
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
          <Route
            path='/techadmin/dashboard'
            element={
              <ProtectedRoute fallbackPath='/techadmin/login' allowedRoles={["tech_admin"]}>
                <TechAdminDashboard />
              </ProtectedRoute>
            }
          />
        </Route>

      </Routes>
    </Router>
  );
}

export default Main;
