import { BrowserRouter as Router, Routes, Route, useNavigate } from 'react-router-dom';
import App from '../App';
import SessionPage from '../components/SessionPage';
import Login from '../components/Auth/login';
import Signup from '../components/Auth/signup';

function Main() {
    return (
      <Router>
        <Routes>
          <Route path="/" element={<App />} />
          <Route path="/:room" element={<SessionPage />} />
          <Route path="/admin" element={<Login />} />
          <Route path="/signup" element={<Signup />} />
        </Routes>
      </Router>
    );
  }
  
export default Main;
  