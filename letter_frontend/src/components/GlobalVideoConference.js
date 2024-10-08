import React, { useEffect, useState, useRef } from 'react';
import { Button } from 'react-bootstrap';

const GlobalVideoConference = () => {
    const [isVisible, setIsVisible] = useState(false); // State to control video conference visibility
    const [isResizing, setIsResizing] = useState(false); // Tracks if resizing is happening
    const [isDragging, setIsDragging] = useState(false); // Tracks if dragging is happening

    const resizeRef = useRef(null); // Reference to the resize handle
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

    // Function to handle dragging of the video container
    const handleDragStart = (event) => {
        // Prevent dragging if resizing is currently happening
        if (isResizing || resizeRef.current.contains(event.target)) return;

        setIsDragging(true); // Indicate that dragging has started

        event.preventDefault(); // Prevent default behavior (e.g., text selection)
        const element = videoRef.current; // Get the current video container element
        const isTouch = event.type === 'touchstart'; // Check if the event is touch-based
        const clientX = isTouch ? event.touches[0].clientX : event.clientX; // Get X coordinate
        const clientY = isTouch ? event.touches[0].clientY : event.clientY; // Get Y coordinate

        // Calculate the shift between mouse/touch position and element's position
        let shiftX = clientX - element.getBoundingClientRect().left;
        let shiftY = clientY - element.getBoundingClientRect().top;

        // Function to move the container to a new position
        const moveAt = (pageX, pageY) => {
            element.style.left = `${pageX - shiftX}px`; // Update the left position
            element.style.top = `${pageY - shiftY}px`; // Update the top position
        };

        // Function to track movement and move the container accordingly
        const onMove = (moveEvent) => {
            const pageX = isTouch ? moveEvent.touches[0].pageX : moveEvent.pageX;
            const pageY = isTouch ? moveEvent.touches[0].pageY : moveEvent.pageY;
            moveAt(pageX, pageY);
        };

        // Stop dragging when the mouse/touch is released
        const onStop = () => {
            setIsDragging(false); // Indicate that dragging has stopped
            document.removeEventListener(isTouch ? 'touchmove' : 'mousemove', onMove); // Remove move listener
            document.removeEventListener(isTouch ? 'touchend' : 'mouseup', onStop); // Remove stop listener
        };

        // Add event listeners to handle dragging
        document.addEventListener(isTouch ? 'touchmove' : 'mousemove', onMove);
        document.addEventListener(isTouch ? 'touchend' : 'mouseup', onStop);
    };

    // Function to handle resizing of the video container
    const handleResize = (event) => {
        // Prevent resizing if dragging is currently happening
        if (isDragging) return;

        setIsResizing(true); // Indicate that resizing has started

        const element = videoRef.current; // Get the video container element
        const isTouch = event.type === 'touchstart'; // Check if the event is touch-based
        const initialWidth = element.offsetWidth; // Store the initial width
        const initialHeight = element.offsetHeight; // Store the initial height
        const startX = isTouch ? event.touches[0].clientX : event.clientX; // Starting X coordinate
        const startY = isTouch ? event.touches[0].clientY : event.clientY; // Starting Y coordinate

        // Function to adjust the size of the container
        const onResize = (moveEvent) => {
            const clientX = isTouch ? moveEvent.touches[0].clientX : moveEvent.clientX; // Current X position
            const clientY = isTouch ? moveEvent.touches[0].clientY : moveEvent.clientY; // Current Y position
            const newWidth = initialWidth + (clientX - startX); // Calculate new width
            const newHeight = initialHeight + (clientY - startY); // Calculate new height

            element.style.width = `${newWidth}px`; // Update width
            element.style.height = `${newHeight}px`; // Update height
        };

        // Stop resizing when the mouse/touch is released
        const onStopResize = () => {
            setIsResizing(false); // Indicate that resizing has stopped
            document.removeEventListener(isTouch ? 'touchmove' : 'mousemove', onResize); // Remove resize listener
            document.removeEventListener(isTouch ? 'touchend' : 'mouseup', onStopResize); // Remove stop listener
        };

        // Add event listeners to handle resizing
        document.addEventListener(isTouch ? 'touchmove' : 'mousemove', onResize);
        document.addEventListener(isTouch ? 'touchend' : 'mouseup', onStopResize);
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
                    className="global-video-call draggable" // Apply draggable class for styling
                    ref={videoRef} // Assign the container reference
                    onMouseDown={handleDragStart} // Start dragging on mouse down
                    onTouchStart={handleDragStart} // Handle touch dragging
                    style={{
                        position: 'absolute',
                        top: '10px',
                        left: '10px',
                        border: '2px solid #007bff', // Blue border for the container
                        zIndex: 1000, // High z-index to place the container above other elements
                        width: '90%', // Responsive width of the container
                        maxWidth: '500px', // Maximum width of the container
                        height: '400px', // Default height of the container
                    }}
                >
                    <div id="jitsi-container"></div> {/* Container where Jitsi will be embedded */}

                    {/* Resize handle at the bottom-right corner */}
                    <div
                        ref={resizeRef} // Reference to resize handle
                        onMouseDown={handleResize} // Start resizing on mouse down
                        onTouchStart={handleResize} // Handle touch resizing
                        style={{
                            position: 'absolute',
                            top: '25%',
                            right: '0',
                            width: '20px',
                            height: '20px',
                            background: '#007bff', // Blue background for the resize handle
                            cursor: 'se-resize', // South-East resize cursor
                            zIndex: 1001, // Higher z-index for the resize handle
                        }}
                    />
                </div>
            )}
        </div>
    );
};

export default GlobalVideoConference;