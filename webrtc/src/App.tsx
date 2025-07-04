import { useState } from 'react'
import { useNavigate } from 'react-router-dom';
import axios from 'axios';
import './App.css'
import { Container, Row, Col } from 'react-bootstrap';

type USERS = {
  id: number;
  name: string;
  email: string;
}

const MAX_USERS = 5;

function App() {
  const [rooms, setRooms] = useState<any[]>([])
  const navigate = useNavigate();

const generatRooms = async() => {
  try {
    const db_result = await axios.get<USERS[]>('http://localhost:6969/db_api/users')
    const name = db_result.data
    console.log("name", name)

    const createRooms = name.map((user, index: number) => {
      const id = `room${index + 1}`
      const roomName = `Room ${index + 1}`
      const host = user.name
      const countKey = `${id}_count`;
      const userCount = parseInt(localStorage.getItem(countKey) || '0', 10);
      const isActive = localStorage.getItem(id) === 'true';

      return { id, roomName, host, isActive, userCount };
    });

    setRooms(createRooms);
  }catch(err){
    console.log('Error loading database names', err);

  }
}

if(rooms.length == 0){
  generatRooms();
}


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
                <h4>{room.roomName}</h4>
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
    </>
  )
}

export default App
