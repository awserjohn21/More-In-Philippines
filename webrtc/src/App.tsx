import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom';
import './App.css'
import { Container, Row, Col } from 'react-bootstrap';
import { parse } from 'path';

const MAX_USERS = 5;

function App() {
  const [sessionKey, setSessionKey] = useState('');
  const [inputSessionKey, setInputSessionKey] = useState('');
  const navigate = useNavigate();

  // const createSession = () => {
  //   const uniqueSessionKey = [...Array(12)].map(() => Math.floor(Math.random() * 16).toString(16)).join('');
  //   setSessionKey(uniqueSessionKey);
  //   navigate(`/session/${uniqueSessionKey}`);
  // };

  // const joinSession = () => {
  //   if (inputSessionKey.length === 12) {
  //     navigate(`/session/${inputSessionKey}`);
  //   } else {
  //     alert("Invalid session key. It must be a 12-digit hex code.");
  //   }
  // };

const getInitialRooms = () => ([
  { id: 'room1', name: 'Room 1', host: 'main-dev main-dev' },
  { id: 'room2', name: 'Room 2', host: 'main-dev main-dev' },
  { id: 'room3', name: 'Room 3', host: 'main-dev main-dev' }
].map(room => {
  const countKey = `${room.id}_count`;
  const userCount = parseInt(localStorage.getItem(countKey) || '0', 10);
  return {
    ...room,
    isActive: localStorage.getItem(room.id) === 'true',
    userCount
  };
}));


  const [rooms, setRooms] = useState(getInitialRooms());

  const joinRoom = (roomid: string) => {
    const countKey = `${roomid}_count`;
    const currentCount = parseInt(localStorage.getItem(countKey) || '0');

    if(currentCount>=MAX_USERS){
      alert('Room is full');
      return;
    }

    localStorage.setItem(roomid, 'true');
    localStorage.setItem(countKey, (currentCount+1).toString());
    localStorage.setItem('Current Room', roomid);

    setRooms(prevRooms => prevRooms.map(room =>
      roomid === room.id 
      ? { ...room, isActive: true, userCount: currentCount+1 } 
      : room
    ))

    navigate(`/${roomid}`);
  }

  return (
    <>
      <Container fluid className='d-flex flex-column justify-content-center align-items-center min-vh-100'>
        <Row>
          <Col>
            <h1>Auto Drafter</h1>
          </Col>
        </Row>

        <Row className='px-5' style={{maxWidth: '70%'}}>
          <Col >
            <p>Auto Drafter is an advanced document automation tool specifically designed for law firms and legal professionals. 
            It streamlines the process of generating various legal documents, such as letters, judicial affidavits, pleadings, 
            and other necessary filings. By utilizing templates and customizable fields, Auto Drafter enhances efficiency, 
            reduces errors, and saves time for legal practitioners.</p>
          </Col>
        </Row>

        <Row>
          <h3 className='text-center'>Rooms</h3>
          {rooms.map(room => (
            <Col className='text-center'>
              <div className="p-3 border border-dark rounded shadow-sm" key={room.id}>
                <h4>{room.name}</h4>
                <p>{room.host}</p>
                <p>Status: {room.isActive ? 'Active 🟢' : 'Inactive 🔴'}</p>
                <p>Users: {room.userCount} / {MAX_USERS}</p>
                <button onClick={() => joinRoom(room.id)}
                        disabled={room.userCount>=MAX_USERS}>
                          {room.userCount >= MAX_USERS ? 'Full' : 'Join'}
                </button>
              </div>
          </Col>
          ))}
        </Row>
      </Container>


      {/* <h1>Auto Drafter</h1>

      <p>Auto Drafter is an advanced document automation tool specifically designed for law firms and legal professionals. 
        It streamlines the process of generating various legal documents, such as letters, judicial affidavits, pleadings, 
        and other necessary filings. By utilizing templates and customizable fields, Auto Drafter enhances efficiency, 
        reduces errors, and saves time for legal practitioners.</p> */}

      {/* <div className="card">
        <button onClick={createSession}>Create Session</button>
        {sessionKey && <p>Session Key: #{sessionKey}</p>}
        <input 
          type="text" 
          placeholder="Enter session key" 
          value={inputSessionKey} 
          onChange={(e) => setInputSessionKey(e.target.value)} 
        />
        <button onClick={joinSession}>Join</button>
      </div> */}

      {/* <div className="card">
        {rooms.map(room => (
            <div className="card-container" key={room.id}>
              <h4>{room.name}</h4>
              <p>{room.host}</p>
              <p>Status: {room.isActive ? 'Active 🟢' : 'Inactive 🔴'}</p>
              <button onClick={() => joinRoom(room.id)}>Join {room.name}</button>
            </div>
          ))}
      </div> */}
    </>
  )
}

export default App
