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
                roomName: "default-room", // Room name for the Jitsi conference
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
    const handleDrag = (event) => {
        const element = videoRef.current; // Get the draggable container
        let shiftX = event.clientX - element.getBoundingClientRect().left; // Calculate the X offset
        let shiftY = event.clientY - element.getBoundingClientRect().top;  // Calculate the Y offset

        // Function to move the container to a new position
        const moveAt = (pageX, pageY) => {
            element.style.left = `${pageX - shiftX}px`; // Set new left position
            element.style.top = `${pageY - shiftY}px`; // Set new top position
        };

        // Track mouse movement to move the container
        const onMouseMove = (event) => {
            moveAt(event.pageX, event.pageY); // Move container as mouse moves
        };

        document.addEventListener('mousemove', onMouseMove); // Listen for mousemove event

        // Remove the drag functionality when the mouse button is released
        document.onmouseup = () => {
            document.removeEventListener('mousemove', onMouseMove); // Stop tracking mouse movement
            document.onmouseup = null; // Clean up mouseup event listener
        };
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
                    onMouseDown={handleDrag}
                >
                    <div id="jitsi-container"></div>
                </div>
            )}
        </div>
    );
};

export default GlobalVideoConference;