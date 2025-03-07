import { useEffect, useRef, useState } from "react";

const VideoChat = () => {
  const localVideoRef = useRef<HTMLVideoElement>(null);
  const remoteVideoRef = useRef<HTMLVideoElement>(null);
  const peerConnectionRef = useRef<RTCPeerConnection | null>(null);
  const [ws, setWs] = useState<WebSocket | null>(null);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const pendingCandidatesRef = useRef<RTCIceCandidateInit[]>([]);

  useEffect(() => {
    // Retrieve session ID from localStorage
    const storedSessionId = localStorage.getItem("Session ID");
    if (storedSessionId) {
      setSessionId(storedSessionId);
    } else {
      // If no session ID, generate a new one and store it
      const newSessionId = Date.now().toString(); // Using timestamp as a session ID
      localStorage.setItem("sessionId", newSessionId);
      setSessionId(newSessionId);
    }
  }, []);

  useEffect(() => {
    if (!sessionId) return;

    console.log(`ℹ️ Creating WebSocket for session: ${sessionId}`);
    const socket = new WebSocket(`ws://localhost:3030/ws/${sessionId}`);

    socket.onopen = () => {
      console.log(`✅ WebSocket connected`);
    };

    socket.onclose = (event) => {
      console.log(`❌ WebSocket disconnected - Reason:`, event.reason);
      setWs(null);
    };

    socket.onerror = (error) => {
      console.error("🚨 WebSocket error:", error);
    };

    socket.onmessage = async (message) => {
      try {
        const data = JSON.parse(message.data);
        console.log(`📩 Received message:`, data);

        if (!data || !data.type) {
          console.error("🚨 Received an invalid WebSocket message:", data);
          return;
        }

        switch (data.type) {
          case "offer":
            console.log("📥 Offer received:", data.offer);
            await handleOffer(data.offer);
            break;
          case "answer":
            console.log("📥 Answer received:", data);
            await handleAnswer(data);
            break;
          case "candidate":
            console.log("📥 ICE candidate received:", data.candidate);
            await handleCandidate(data.candidate);
            break;
          default:
            console.warn("⚠️ Unknown message type:", data.type);
        }
      } catch (error) {
        console.error("🚨 Error parsing WebSocket message:", error);
      }
    };

    setWs(socket);

    return () => {
      console.log("🛑 Cleaning up WebSocket...");
      socket.close();
    };
  }, [sessionId]);

  useEffect(() => {
    if (remoteVideoRef.current && remoteStream) {
      remoteVideoRef.current.srcObject = remoteStream;
    }
  }, [remoteStream]);

  const initializePeerConnection = async () => {
    if (peerConnectionRef.current) {
      console.warn("⚠️ PeerConnection already exists, skipping initialization");
      return;
    }

    peerConnectionRef.current = new RTCPeerConnection({
      iceServers: [{ urls: "stun:stun.l.google.com:19302" }],
    });

    peerConnectionRef.current.ontrack = (event) => {
      console.log("🎥 Remote track received", event.streams);
      if (event.streams.length > 0) {
        setRemoteStream(event.streams[0]);
      }
    };

    peerConnectionRef.current.onicecandidate = (event) => {
      if (event.candidate) {
        console.log("📡 Sending ICE candidate");
        ws?.send(JSON.stringify({ type: "candidate", candidate: event.candidate }));
      }
    };

    peerConnectionRef.current.oniceconnectionstatechange = () => {
      console.log("🔄 ICE Connection State:", peerConnectionRef.current?.iceConnectionState);
    };

    const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
    if (localVideoRef.current) localVideoRef.current.srcObject = stream;
    stream.getTracks().forEach((track) => peerConnectionRef.current?.addTrack(track, stream));
  };

  const processPendingCandidates = async () => {
    if (!peerConnectionRef.current || !peerConnectionRef.current.remoteDescription) {
      console.warn("⚠️ Remote description missing; cannot process ICE candidates yet");
      return;
    }
    while (pendingCandidatesRef.current.length) {
      const candidate = pendingCandidatesRef.current.shift();
      if (candidate) {
        console.log("📩 Processing queued ICE candidate:", candidate);
        try {
          await peerConnectionRef.current.addIceCandidate(new RTCIceCandidate(candidate));
        } catch (error) {
          console.error("🚨 Failed to add queued ICE candidate:", error);
        }
      }
    }
  };

  const startCall = async () => {
    if (!sessionId) {
      alert("Please wait for the session to be established.");
      return;
    }

    if (!ws) {
      console.warn("❌ WebSocket not connected yet. Retrying...");
      setTimeout(startCall, 500); // Retry after 500ms
      return;
    }

    console.log("📞 Starting call");
    await initializePeerConnection();

    if (!peerConnectionRef.current) {
      console.warn("❌ PeerConnection not initialized!");
      return;
    }

    const offer = await peerConnectionRef.current.createOffer();
    await peerConnectionRef.current.setLocalDescription(offer);

    console.log("📡 Sending offer:", offer);
    ws.send(JSON.stringify({ type: "offer", offer }));
  };

  const waitForWebSocket = async () => {
    return new Promise<void>((resolve, reject) => {
      let retries = 10;
      const interval = setInterval(() => {
        if (ws && ws.readyState === WebSocket.OPEN) {
          console.log("✅ WebSocket is now open!");
          clearInterval(interval);
          resolve();
        }
        retries--;
        if (retries === 0) {
          clearInterval(interval);
          console.error("❌ WebSocket did not open in time.");
          reject(new Error("WebSocket did not open in time."));
        }
      }, 500);
    });
  };

  const handleOffer = async (offer: RTCSessionDescriptionInit) => {
    console.log("🔁 Handling received offer...");
    await initializePeerConnection();

    if (!peerConnectionRef.current) return;

    await peerConnectionRef.current.setRemoteDescription(new RTCSessionDescription(offer));
    console.log("✅ Remote description set from offer");
    await processPendingCandidates();

    const answer = await peerConnectionRef.current.createAnswer();
    await peerConnectionRef.current.setLocalDescription(answer);

    console.log("📡 Preparing to send answer:", answer);

    try {
      if (!ws) {
        console.warn("⚠️ WebSocket is null, waiting for initialization...");
        await new Promise((resolve) => setTimeout(resolve, 500)); // Small delay for ws initialization
      }

      await waitForWebSocket(); // 🔥 Ensure WebSocket is open

      console.log("📡 Sending answer now:", answer);
      ws!.send(JSON.stringify({ type: "answer", answer })); // Use ws! since we ensured it's not null
    } catch (err) {
      console.error("🚨 WebSocket failed to open, aborting answer send.", err);
    }
  };

  const handleAnswer = async (answer: RTCSessionDescriptionInit) => {
    console.log("🔁 Handling received answer...", answer);

    if (!answer || !answer.type || !answer.sdp) {
      console.error("🚨 Invalid answer received:", answer);
      return;
    }

    if (!peerConnectionRef.current) {
      console.error("❌ PeerConnection is null, cannot process answer.");
      return;
    }

    try {
      await peerConnectionRef.current.setRemoteDescription(new RTCSessionDescription(answer));
      console.log("✅ Remote description set from answer");
      await processPendingCandidates();
    } catch (error) {
      console.error("🚨 Failed to set remote description:", error);
    }
  };

  const handleCandidate = async (candidate: RTCIceCandidateInit) => {
    if (!peerConnectionRef.current) {
      console.warn("⚠️ PeerConnection not initialized; queuing ICE candidate");
      pendingCandidatesRef.current.push(candidate);
      return;
    }

    if (!peerConnectionRef.current.remoteDescription) {
      console.log("⏳ Remote description not set; queuing candidate");
      pendingCandidatesRef.current.push(candidate);
    } else {
      console.log("📩 Adding ICE candidate:", candidate);
      try {
        await peerConnectionRef.current.addIceCandidate(new RTCIceCandidate(candidate));
      } catch (error) {
        console.error("🚨 Failed to add ICE candidate:", error);
      }
    }
  };

  return (
    <div>
      <h2>🎥 WebRTC Video Chat</h2>
      {sessionId ? (
        <>
          <div style={{ display: "flex", gap: "10px" }}>
            <video ref={localVideoRef} autoPlay playsInline muted style={{ width: "45%", border: "2px solid black" }} />
            <video ref={remoteVideoRef} autoPlay playsInline style={{ width: "45%", border: "2px solid red" }} />
          </div>
          <button onClick={startCall}>Start Call</button>
        </>
      ) : (
        <p>Loading...</p>
      )}
    </div>
  );
};

export default VideoChat;
