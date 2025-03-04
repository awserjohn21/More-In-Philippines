import { useState } from 'react';

import SessionModal from './components/modal';
import 'bootstrap/dist/css/bootstrap.min.css';
import 'bootstrap/dist/js/bootstrap.bundle.min.js';

import './App.css'

function App() {
  const [sessionId, setSessionId] = useState<string | null>(null);
  const createSession = async () => {
    try {
      const response = await fetch('http://localhost:6969/api/create-session', { 
        method: 'POST', 
        headers: { "Content-Type": "application/json" }
      });
  
      if (!response.ok) {
        throw new Error(`HTTP error! Status: ${response.status}`);
      }
  
      const data = await response.text();
      console.log("Session ID:", data);
      setSessionId(data);
    } catch (error) {
      console.error("Error creating session:", error);
    }
  };

  return (
    <>
      <div>
        <h1>Welcome to MIL - Online</h1>
        <p>Auto Drafter is an advanced document automation tool specifically designed for law firms and legal professionals. 
        It streamlines the process of generating various legal documents, such as letters, judicial affidavits, pleadings, 
        and other necessary filings. By utilizing templates and customizable fields, Auto Drafter enhances efficiency, 
        reduces errors, and saves time for legal practitioners.</p>
      </div>

      <div className="card">
        <button onClick={createSession}>Create Session</button>
      </div>

      <SessionModal sessionId={sessionId} onClose={() => setSessionId(null)}/>
    </>
  )
}

export default App
