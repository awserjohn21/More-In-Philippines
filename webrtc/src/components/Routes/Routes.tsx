import { BrowserRouter as Router, Routes, Route} from 'react-router-dom';
import ProtectedRoute from './ProtectedRoute';
import { useLoginState } from '../States/AuthStates';

import { getCookie } from '../Utils/GlobalUtils';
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
import Feed from '../Feed/feed';
import Calendar from '../Client/Calendar/calendar';
import LawyersPage from '../Client/Lawyers/lawyers';
import LawyerCalendar from '../Admin/Calendar/LawyerCalendar';
import ApprovalRequests from '../Admin/Approvals/ApprovalRequestsPage';
import Profile from '../ProfileSettings/Profile';
// import Step1 from '../components/Auth/credsVerification';
// import Step2 from '../components/Auth/idVerification';
// import Step3 from '../components/Auth/faceVerification';


function Main() {
  const { formData } = useLoginState((state) => state);
    return (
      <Router>
        <Routes>
          <Route path="/" element={<App />} />
          <Route path="/session/:room" element={<SessionPage />} />
          <Route path="/admin/calendar" element={<LawyerCalendar />} />
          <Route path="/admin" element={<Login />} />
          <Route path="/admin/signup" element={<Signup />} />
          <Route path='/feed' element={<Feed />} />
          {/* <Route path='/admin' element={<AdminMain />} /> */}
          <Route path='/lawyers/:lawyerId/bookings' element={<Calendar />} />
          <Route path='/lawyers' element={<LawyersPage />} />
          {/* <Route path='/admin/dashboard' element={<AdminMain />} /> */}
          {/* <Route path='/admin/verification' element={<Verification />} /> */}

          <Route
            path="/admin/verification"
            element={
              <ProtectedRoute fallbackPath='/admin'>
                <Verification />
              </ProtectedRoute>
            }
          />

          <Route
            path="/user/lawyers"
            element={
              <ProtectedRoute fallbackPath='/login'>
                <LawyersPage />
              </ProtectedRoute>
            }
          />

          <Route
            path="/user/lawyers/:lawyerId/bookings"
            element={
              <ProtectedRoute fallbackPath='/login'>
                <Calendar />
              </ProtectedRoute>
            }
          />

          <Route
            path="/admin/dashboard"
            element={
              <ProtectedRoute condition={getCookie('auth_token') !== undefined} fallbackPath='/admin'>
                <AdminMain />
              </ProtectedRoute>
            }
          />
          <Route
            path="/admin/profile"
            element={
              <ProtectedRoute condition={getCookie('auth_token') !== undefined} fallbackPath='/admin'>
                <Profile />
              </ProtectedRoute>
            }
          />
          <Route
            path="/profile"
            element={
              <ProtectedRoute fallbackPath='/admin'>
                <Profile />
              </ProtectedRoute>
            }
          />

          <Route
            path="/admin/approvals"
            element={
              <ProtectedRoute condition={getCookie('auth_token') !== undefined} fallbackPath='/admin'>
                <ApprovalRequests />
              </ProtectedRoute>
            }
          />



          {/* <Route path='/signup/credsverification' element={<Step1 />} />
          <Route path='/signup/idverification' element={<Step2 />} />
          <Route path='/signup/faceverification' element={<Step3 />} /> */}
          
          <Route path='/home' element={<CHome />} />
          <Route path='/login' element={<CLogin />}/>
          <Route path='/signup' element={<CSignup />} />
          <Route path='/generatekey' element={<CGenerateKey />} />

        </Routes>
      </Router>
    );
  }
  
export default Main;


