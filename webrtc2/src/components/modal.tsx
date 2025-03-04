import { useEffect, useRef } from 'react';
import { Modal } from 'bootstrap';
import Swal from 'sweetalert2';
import { useNavigate } from 'react-router-dom';

interface SessionModalProps {
  sessionId: string | null;
  onClose: () => void;
}

const SessionModal = ({ sessionId, onClose }: SessionModalProps) => {
  const modalRef = useRef<HTMLDivElement | null>(null);
  const bootstrapModalRef = useRef<Modal | null>(null);
  const navigate = useNavigate();

  useEffect(() => {
    if (sessionId && modalRef.current) {
      bootstrapModalRef.current = new Modal(modalRef.current);
      bootstrapModalRef.current.show();
    }
  }, [sessionId]);

  const handleClose = () => {
    if (bootstrapModalRef.current) {
      bootstrapModalRef.current.hide(); // Hide the modal before calling onClose
    }
    onClose();
  };

  const joinSession = () =>{
    if(sessionId){
      navigate(`/session/${sessionId}`);
      if(bootstrapModalRef.current){
        bootstrapModalRef.current.hide();
      }
    }else{
      Swal.fire({
        title: 'Error',
        text: 'Session ID not found',
        icon: 'error',
        timer: 2000,
        showConfirmButton: false,
        timerProgressBar: true,
        position: 'top-end',
      });
    }
  }

  const copy_to_clipboard = async () => {
    if (sessionId) {
      try {
        await navigator.clipboard.writeText(`http://localhost:6969/session/${sessionId}`);
        Swal.fire({
          title: 'URL Copied to Clipboard',
          text: 'The session URL has been copied to your clipboard.',
          icon: 'success',
          timer: 2000,
          showConfirmButton: false,
          timerProgressBar: true,
          position: 'top-end',
        });
      } catch (error) {
        console.error("Failed to copy session link", error);
        Swal.fire({
          title: 'Error',
          text: 'Failed to copy the session link to the clipboard.',
          icon: 'error',
          timer: 2000,
          showConfirmButton: false,
          timerProgressBar: true,
          position: 'top-end',
        });
      }
    }
  };

  return (
    <div className="modal fade" id="sessionModal" tabIndex={-1} aria-labelledby="sessionModalLabel" aria-hidden="true" ref={modalRef}>
      <div className="modal-dialog">
        <div className="modal-content">
          <div className="modal-header">
            <h5 className="modal-title" id="sessionModalLabel">Session Created</h5>
            <button type="button" className="btn-close" onClick={handleClose}></button>
          </div>
          <div className="modal-body">
            {sessionId && (
              <p>
                Session URL: <a href={`http://localhost:6969/session/${sessionId}`} target="_blank" rel="noopener noreferrer">
                  http://localhost:6969/session/{sessionId}
                </a>
              </p>
            )}
            <button onClick={copy_to_clipboard}>Copy</button>
          </div>
          <div className="modal-footer">
            <button type="button" className="btn btn-primary" onClick={joinSession}>Join Room</button>
            <button type="button" className="btn btn-secondary" onClick={handleClose}>Close</button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default SessionModal;
