import React, { useState } from 'react';
import { Button } from 'react-bootstrap';

const GlobalVideoConference = () => {
    const [conferenceWindow, setConferenceWindow] = useState(null);

    // Open the video conference in a new browser window
    const handleShowConference = () => {
        if (!conferenceWindow || conferenceWindow.closed) {
            const newWindow = window.open(
                '',
                'Video Conference',
                'width=800,height=600,top=100,left=100'
            );
            newWindow.document.write(`
                <html>
                    <head><title>Video Conference</title></head>
                    <body>
                        <div id="jitsi-container" style="width:100%;height:100%;"></div>
                    </body>
                </html>
            `);
            newWindow.document.close();

            const domain = "meet.jit.si";
            const options = {
                roomName: "default-room",
                width: '100%',
                height: '100%',
                parentNode: newWindow.document.getElementById("jitsi-container"),
                configOverwrite: {
                    startWithAudioMuted: true,
                    startWithVideoMuted: true,
                }
            };
            const api = new window.JitsiMeetExternalAPI(domain, options);

            // Store the new window instance for future reference
            setConferenceWindow(newWindow);

            // Handle the window close event
            newWindow.onbeforeunload = () => {
                setConferenceWindow(null);
                api.dispose();
            };
        }
    };

    // Close the video conference window
    const handleCloseConference = () => {
        if (conferenceWindow && !conferenceWindow.closed) {
            conferenceWindow.close();
            setConferenceWindow(null);
        }
    };

    return (
        <div>
            {!conferenceWindow && (
                <Button variant="primary" onClick={handleShowConference} className='m-2'>
                    Show Video Conference
                </Button>
            )}
            {conferenceWindow && (
                <Button variant="danger" onClick={handleCloseConference} className="m-2">
                    Close Video Conference
                </Button>
            )}
        </div>
    );
};

export default GlobalVideoConference;
