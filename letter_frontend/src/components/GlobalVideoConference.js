import React, { useEffect, useState, useRef } from 'react';
import { Button } from 'react-bootstrap';

const GlobalVideoConference = () => {
    const [isVisible, setIsVisible] = useState(false);
    const videoRef = useRef(null);
    const resizeRef = useRef(null);
    const [api, setApi] = useState(null);
    const [isResizing, setIsResizing] = useState(false);
    const [isDragging, setIsDragging] = useState(false);

    useEffect(() => {
        if (isVisible) {
            const domain = "meet.jit.si";
            const options = {
                roomName: "auto-drafter-room",
                width: '100%',
                height: '100%',
                parentNode: document.getElementById("jitsi-container"),
                configOverwrite: {
                    startWithAudioMuted: true,
                    startWithVideoMuted: true,
                }
            };
            const jitsiApi = new window.JitsiMeetExternalAPI(domain, options);
            setApi(jitsiApi);

            return () => jitsiApi.dispose();
        }
    }, [isVisible]);

    const handleDragStart = (event) => {
        if (isResizing || resizeRef.current.contains(event.target)) return;
        setIsDragging(true);
        event.preventDefault();
        const element = videoRef.current;
        const isTouch = event.type === 'touchstart';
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
            setIsDragging(false);
            document.removeEventListener(isTouch ? 'touchmove' : 'mousemove', onMove);
            document.removeEventListener(isTouch ? 'touchend' : 'mouseup', onStop);
        };

        document.addEventListener(isTouch ? 'touchmove' : 'mousemove', onMove);
        document.addEventListener(isTouch ? 'touchend' : 'mouseup', onStop);
    };

    const handleResize = (event) => {
        if (isDragging) return;
        setIsResizing(true);
        const element = videoRef.current;
        const isTouch = event.type === 'touchstart';
        const initialWidth = element.offsetWidth;
        const initialHeight = element.offsetHeight;
        const startX = isTouch ? event.touches[0].clientX : event.clientX;
        const startY = isTouch ? event.touches[0].clientY : event.clientY;

        const onResize = (moveEvent) => {
            const clientX = isTouch ? moveEvent.touches[0].clientX : moveEvent.clientX;
            const clientY = isTouch ? moveEvent.touches[0].clientY : moveEvent.clientY;
            const newWidth = initialWidth + (clientX - startX);
            const newHeight = initialHeight + (clientY - startY);

            element.style.width = `${newWidth}px`;
            element.style.height = `${newHeight}px`;
        };

        const onStopResize = () => {
            setIsResizing(false);
            document.removeEventListener(isTouch ? 'touchmove' : 'mousemove', onResize);
            document.removeEventListener(isTouch ? 'touchend' : 'mouseup', onStopResize);
        };

        document.addEventListener(isTouch ? 'touchmove' : 'mousemove', onResize);
        document.addEventListener(isTouch ? 'touchend' : 'mouseup', onStopResize);
    };

    const handleClose = () => {
        if (api) {
            api.dispose();
            setIsVisible(false);
        }
    };

    return (
        <div>
            {!isVisible && (
                <Button variant="primary" onClick={() => setIsVisible(true)} className="m-2">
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
                    className="global-video-call"
                    ref={videoRef}
                    onMouseDown={handleDragStart}
                    onTouchStart={handleDragStart}
                >
                    <div id="jitsi-container"></div>
                    <div
                        ref={resizeRef}
                        className="resize-handle"
                        onMouseDown={handleResize}
                        onTouchStart={handleResize}
                    />
                </div>
            )}
        </div>
    );
};

export default GlobalVideoConference;
