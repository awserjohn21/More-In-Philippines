import { useEffect, useState } from "react";
import { Button, Offcanvas, Card } from "react-bootstrap";
import { useNavigate } from "react-router-dom";
import axios from "axios";

import { useQuillState } from "../../../States/QuillStates";


const AdminSidebar = () => {
  const navigate = useNavigate();
  const [show, setShow] = useState(false);
  const [data, setData] = useState<any>(null);

  const toggleSidebar = () => setShow(!show);

  const handleSelectDoc = (docs: string) => {
    useQuillState.getState().setSelectedQuill(docs);
    setShow(false); // close sidebar
  };

  useEffect(() => {
    const fetchData = async () => {
      try {
          const data_result = await axios.get("http://localhost:6969/db_api/data", {
              withCredentials: true
          })
          console.log("data_result", data_result.data);
          setData(data_result.data);
      } catch (error) {
          console.error("Not Authenticated", error)
          navigate("/admin");
      }
  }
  fetchData();
  }, []);

  return (
    <>
      <Button
        variant="primary"
        onClick={toggleSidebar}
        className="m-2"
      >
        ☰ Admin Menu
      </Button>

      <Offcanvas show={show} onHide={toggleSidebar} scroll backdrop={false}>
        <Offcanvas.Header closeButton>
          <Offcanvas.Title>Admin Panel</Offcanvas.Title>
        </Offcanvas.Header>
        <Offcanvas.Body>
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              overflowY: 'auto',
              gap: '1rem',
              paddingRight: '1rem',
            }}
          >
            {data?.map((item: any, index: number) => (
              <Card key={index} 
                  style={{ width: '100%' }} 
                  onClick={() => handleSelectDoc(item.docs)}
                  className="shadow-sm text-center"
                >
                <Card.Body>
                  <Card.Title>{item.ticket_number}</Card.Title>
                  <Card.Text>{item.name}</Card.Text>
                  <Card.Text>{item.description}</Card.Text>
                  <Card.Text>{item.created_at}</Card.Text>
                </Card.Body>
              </Card>
            ))}
          </div>
        </Offcanvas.Body>
      </Offcanvas>
    </>
  );
};

export default AdminSidebar;
