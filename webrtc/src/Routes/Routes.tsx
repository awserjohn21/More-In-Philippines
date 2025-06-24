import { BrowserRouter as Router, Routes, Route} from 'react-router-dom';
import App from '../App';
import SessionPage from '../components/SessionPage';
import Login from '../components/Auth/login';
import Signup from '../components/Auth/signup';
import Verification from '../components/Auth/idVerification';
import FaceVerification from '../components/Auth/faceVerification';

function Main() {
    return (
      <Router>
        <Routes>
          <Route path="/" element={<App />} />
          <Route path="/:room" element={<SessionPage />} />
          <Route path="/admin" element={<Login />} />
          <Route path="/signup" element={<Signup />} />
          <Route path='/signup/verification' element={<Verification />} />
          <Route path='/signup/face' element={<FaceVerification />} />
        </Routes>
      </Router>
    );
  }
  
export default Main;
  