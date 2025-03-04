import React, { useEffect, useRef, useState } from 'react';

const SessionPage = () => {
  const [socket, setSocket] = useState<WebSocket | null>(null);
  const [connected, setConnected] = useState(false);
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const peerConnectionRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const wsRef = useRef<WebSocket | null>(null);

  useEffect(() => {
    console.log('Setting up WebSocket connection...');
    const ws = new WebSocket('ws://127.0.0.1:6969/ws');
    wsRef.current = ws; // Store the WebSocket instance in the ref

    ws.onopen = () => {
      console.log("WebSocket connection opened");
      setConnected(true);
    };

    ws.onclose = (event) => {
      console.log('WebSocket connection closed', event);
      if (event.code !== 1000) {  // 1000 means normal closure
        console.error('Abnormal closure reason:', event);
      }
    };

    ws.onmessage = handleWebSocketMessage;

    setSocket(ws);

    // Cleanup function to close the WebSocket connection when component is unmounted
    return () => {
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        console.log('Cleaning up WebSocket connection...');
        wsRef.current.close(); // Close only if the WebSocket is still open
      } else {
        console.log('WebSocket already closed or not open.');
      }
      wsRef.current = null; // Clean up the reference
    };
  }, []);

  // Get the local media stream (camera and microphone)
  const getUserMedia = async () => {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: true,
      audio: true,
    });
    if (localVideoRef.current) {
      localVideoRef.current.srcObject = stream;
    }
    localStreamRef.current = stream;
    return stream;
  };

  const handleWebSocketMessage = (event: MessageEvent) => {
    const message = JSON.parse(event.data);
    switch (message.type) {
      case 'offer':
        handleOffer(message);
        break;
      case 'answer':
        handleAnswer(message);
        break;
      case 'candidate':
        handleNewICECandidate(message);
        break;
      default:
        break;
    }
  };

  const handleOffer = async (message: any) => {
    const offer = message.sdp;
    peerConnectionRef.current = createPeerConnection();
    await peerConnectionRef.current.setRemoteDescription(new RTCSessionDescription(offer));

    const answer = await peerConnectionRef.current.createAnswer();
    await peerConnectionRef.current.setLocalDescription(answer);

    socket?.send(
      JSON.stringify({
        type: 'answer',
        sdp: answer,
      })
    );
  };

  const handleAnswer = (message: any) => {
    const answer = message.sdp;
    peerConnectionRef.current?.setRemoteDescription(new RTCSessionDescription(answer));
  };

  const handleNewICECandidate = (message: any) => {
    const candidate = message.candidate;
    peerConnectionRef.current?.addIceCandidate(new RTCIceCandidate(candidate));
  };

  const createPeerConnection = () => {
    const pc = new RTCPeerConnection({
      iceServers: [
        {
          urls: 'stun:stun.l.google.com:19302',
        },
      ],
    });

    pc.onicecandidate = (event) => {
      if (event.candidate) {
        socket?.send(
          JSON.stringify({
            type: 'candidate',
            candidate: event.candidate,
          })
        );
      }
    };

    pc.ontrack = (event) => {
      if (remoteVideoRef.current) {
        remoteVideoRef.current.srcObject = event.streams[0];
      }
    };

    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((track) => {
        pc.addTrack(track, localStreamRef.current!);
      });
    }

    return pc;
  };

  const startCall = async () => {
    await getUserMedia();
    const peerConnection = createPeerConnection();

    const offer = await peerConnection.createOffer();
    await peerConnection.setLocalDescription(offer);

    socket?.send(
      JSON.stringify({
        type: 'offer',
        sdp: offer,
      })
    );
  };

  return (
    <div>
      <h1>WebRTC Video Conferencing</h1>
      <div>
        <button onClick={startCall} disabled={!connected}>
          Start Call
        </button>
      </div>
      <div>
        <video ref={localVideoRef} autoPlay muted style={{ width: '300px' }} />
        <video ref={remoteVideoRef} autoPlay style={{ width: '300px' }} />
      </div>
    </div>
  );
};

export default SessionPage;
