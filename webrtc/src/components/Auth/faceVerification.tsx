import { useEffect, useRef } from "react";
import { Container, Row, Col } from "react-bootstrap"
import { Camera, CameraType } from "react-camera-pro";

const FaceVerification = () => {
    const cameraRef = useRef<HTMLVideoElement>(null);

    // useEffect(() => {
    //     const faceCamStart = () => {
    //         navigator.mediaDevices.getUserMedia({video: true}).then((stream) => {
    //             if (videoRef.current) videoRef.current.srcObject = stream;
    //         }).catch((err) => {
    //             console.log(err);
    //         })
    //     }

    //     faceCamStart();
    // }, [])

    return (
        <Container fluid className="d-flex justify-content-center align-items-center vh-100">
            <Row className="w-100 justify-content-center">
                <Col xs={12} md={10} lg={8} xl={6} className="border border-dark rounded p-4 text-center">
                <h3>Face Verification</h3>

                <div style={{ width: '100%', maxWidth: '100%', aspectRatio: '16 / 9' }}>
                    <Camera
                        ref={cameraRef}
                        facingMode="environment"
                        aspectRatio={16 / 9}
                        errorMessages={errMessages}
                    />
                </div>

                </Col>
            </Row>
        </Container>


    )
}

export default FaceVerification

const errMessages: any = {
    noCameraAccessible: <label className='text-light d-block p-0 text-center'>{"No camera device accessible! Permission denied."}</label>,
    permissionDenied: <label className='text-light d-block text-center'>{"Permission denied. Please refresh and give camera permission."}</label>,
    switchCamera: <label className='text-light d-block text-center'>{"It is not possible to switch camera to different one because there is only one video device accessible."}</label>,
    canvas: <label className='text-light d-block text-center'>{"Canvas is not supported."}</label>
  };