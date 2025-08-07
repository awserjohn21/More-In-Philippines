import { useState } from 'react'
import './App.css'
import { Container, Row, Col } from 'react-bootstrap';
import { useNavigate } from 'react-router-dom';
import { generateRooms, joinRoom } from './components/Utils/RoomUtils';

const MAX_USERS = 5;

function App() {
  const [rooms, setRooms] = useState<any[]>([])
  const navigate = useNavigate();
  
  if(rooms.length == 0){
    generateRooms(setRooms);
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
            <Col className='text-center'  key={room.id}>
              <div className="p-3 border border-dark rounded shadow-sm">
                <h4>Room: {room.roomName}</h4>
                <p>{room.host}</p>
                <p>Status: {room.isActive ? 'Active 🟢' : 'Inactive 🔴'}</p>
                <p>Users: {room.userCount} / {MAX_USERS}</p>
                <button onClick={() => joinRoom(room.id, navigate, false)}
                        disabled={room.userCount>=MAX_USERS}>
                          {room.userCount >= MAX_USERS ? 'Full' : 'Join'}
                </button>
              </div>
          </Col>
          ))}
        </Row>
      </Container>
    </>
  )
}

export default App
