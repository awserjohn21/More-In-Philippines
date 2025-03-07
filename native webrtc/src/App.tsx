import { BrowserRouter as Router, Routes, Route } from "react-router-dom";
import Home from "./LandingPage";
import VideoChat from './WebConference'

function App() {


  return (
    <>
    <Router>
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/video-chat/:sessionId" element={<VideoChat />} />
      </Routes>
    </Router>
    </>
  )
}

export default App
