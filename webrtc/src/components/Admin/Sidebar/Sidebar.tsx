import { useEffect, useState } from "react";
import { Button, Offcanvas, Card } from "react-bootstrap";
import api from "../../Utils/apiClient";

import { useQuillState } from "../../States/QuillStates";


/** Admin offcanvas sidebar: fetches documents from API and sets selected Quill doc on card click. */
const AdminSidebar = () => {
  const [show, setShow] = useState(false);
  const [data, setData] = useState<any>(null);

  /** Toggles sidebar visibility. */
  const toggleSidebar = () => setShow(!show);

  /** Sets the selected Quill document in global state and closes the sidebar. */
  const handleSelectDoc = (docs: string) => {
    useQuillState.getState().setSelectedQuill(docs);
    setShow(false); // close sidebar
  };

  /**
   * Fetches document list from API on mount. This sidebar is embedded inside a live
   * video session (SessionPage), not a standalone admin page — a fetch failure here
   * (e.g. the access token not having refreshed yet right after a page reload) must
   * never navigate the admin away from an active session, so we just leave the
   * document list empty and let the sidebar render without it.
   */
  useEffect(() => {
    const fetchData = async () => {
      try {
      const data_result = await api.get(`/db_api/data`);
      console.log("data_result", data_result.data);
      setData(data_result.data);
      } catch (error) {
          console.error("AdminSidebar: failed to load documents", error);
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
