import { useState } from 'react'
import { useNavigate } from 'react-router-dom';
import reactLogo from './assets/react.svg'
import viteLogo from '/vite.svg'
import './App.css'

function App() {
  const [sessionKey, setSessionKey] = useState('');
  const [inputSessionKey, setInputSessionKey] = useState('');
  const navigate = useNavigate();

  const createSession = () => {
    const uniqueSessionKey = [...Array(12)].map(() => Math.floor(Math.random() * 16).toString(16)).join('');
    setSessionKey(uniqueSessionKey);
    navigate(`/session/${uniqueSessionKey}`);
  };

  const joinSession = () => {
    if (inputSessionKey.length === 12) {
      navigate(`/session/${inputSessionKey}`);
    } else {
      alert("Invalid session key. It must be a 12-digit hex code.");
    }
  };

  return (
    <>
      <h1>MIL - Offline</h1>

      <p>Auto Drafter is an advanced document automation tool specifically designed for law firms and legal professionals. 
        It streamlines the process of generating various legal documents, such as letters, judicial affidavits, pleadings, 
        and other necessary filings. By utilizing templates and customizable fields, Auto Drafter enhances efficiency, 
        reduces errors, and saves time for legal practitioners.</p>

      <div className="card">
        <button onClick={createSession}>Create Session</button>
        {sessionKey && <p>Session Key: #{sessionKey}</p>}
        <input 
          type="text" 
          placeholder="Enter session key" 
          value={inputSessionKey} 
          onChange={(e) => setInputSessionKey(e.target.value)} 
        />
        <button onClick={joinSession}>Join</button>
      </div>
    </>
  )
}

export default App
