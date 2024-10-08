import React, { useEffect, useState, useRef } from 'react';
import { Button } from 'react-bootstrap';

const GlobalVideoConference = () => {
    const [isVisible, setIsVisible] = useState(false); // State to control video conference visibility
    const videoRef = useRef(null); // Reference for the draggable container
    const [api, setApi] = useState(null); // State to store the Jitsi API instance

    useEffect(() => {
        // When 'isVisible' changes to true, initialize the Jitsi Meet API
        if (isVisible) {
            const domain = "meet.jit.si"; // Domain for Jitsi Meet
            const options = {
                roomName: "auto-drafter-room", // Room name for the Jitsi conference
                width: '100%', // Full width of the parent container
                height: 600, // Set the height of the video
                parentNode: document.getElementById("jitsi-container"), // Target the container to embed Jitsi
                configOverwrite: {
                    startWithAudioMuted: true, // Start with audio muted
                    startWithVideoMuted: true, // Start with video muted
                }
            };
            // Create the Jitsi Meet API instance
            const jitsiApi = new window.JitsiMeetExternalAPI(domain, options);
            setApi(jitsiApi); // Store the Jitsi API instance in state

            // Clean up function: dispose of the Jitsi instance when component unmounts or 'isVisible' changes
            return () => jitsiApi.dispose();
        }
    }, [isVisible]); // Run this effect when 'isVisible' state changes

    // Function to make the video container draggable
    const handleDragStart = (event) => {
        event.preventDefault(); // Prevent text selection
        const element = videoRef.current;
        const isTouch = event.type === 'touchstart'; // Determine if it's a touch event
        const clientX = isTouch ? event.touches[0].clientX : event.clientX;
        const clientY = isTouch ? event.touches[0].clientY : event.clientY;

        let shiftX = clientX - element.getBoundingClientRect().left;
        let shiftY = clientY - element.getBoundingClientRect().top;

        const moveAt = (pageX, pageY) => {
            element.style.left = `${pageX - shiftX}px`;
            element.style.top = `${pageY - shiftY}px`;
        };

        const onMove = (moveEvent) => {
            const pageX = isTouch ? moveEvent.touches[0].pageX : moveEvent.pageX;
            const pageY = isTouch ? moveEvent.touches[0].pageY : moveEvent.pageY;
            moveAt(pageX, pageY);
        };

        const onStop = () => {
            document.removeEventListener(isTouch ? 'touchmove' : 'mousemove', onMove);
            document.removeEventListener(isTouch ? 'touchend' : 'mouseup', onStop);
        };

        document.addEventListener(isTouch ? 'touchmove' : 'mousemove', onMove);
        document.addEventListener(isTouch ? 'touchend' : 'mouseup', onStop);
    };

    // Function to close the Jitsi call and hide the video container
    const handleClose = () => {
        if (api) {
            api.dispose(); // Dispose of the current Jitsi instance
            setIsVisible(false); // Hide the video conference container
        }
    };

    return (
        <div>
            {!isVisible && (
                <Button variant="primary" onClick={() => setIsVisible(true)} className='m-2'>
                    Open Video Conference
                </Button>
            )}
            {isVisible && (
                <Button variant="danger" onClick={handleClose} className="m-2">
                    Close Video Conference
                </Button>
            )}

            {isVisible && (
                <div
                    id="draggable-video-container"
                    className="global-video-call draggable"
                    ref={videoRef}
                    onMouseDown={handleDragStart} // Handle drag for desktop
                    onTouchStart={handleDragStart} // Handle drag for mobile touch
                    style={{
                        position: 'absolute',
                        top: '10px',
                        left: '10px',
                        border: '2px solid #007bff', // Add border styling
                        zIndex: 1000, // Ensure it's on top
                        width: '90%', // Responsive width
                        maxWidth: '500px', // Set max width for larger screens
                    }}
                >
                    <div id="jitsi-container"></div>
                </div>
            )}
        </div>
    );
};

export default GlobalVideoConference;