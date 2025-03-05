import { useEffect, useRef, useState } from "react";

const VideoChat = () => {
  const localVideoRef = useRef<HTMLVideoElement>(null);
  const remoteVideoRef = useRef<HTMLVideoElement>(null);
  const peerConnectionRef = useRef<RTCPeerConnection | null>(null);
  const [ws, setWs] = useState<WebSocket | null>(null);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const pendingCandidatesRef = useRef<RTCIceCandidateInit[]>([]);

  useEffect(() => {
    const socket = new WebSocket("ws://localhost:3030/ws");

    socket.onopen = () => {
      console.log("✅ WebSocket connected");
    };

    socket.onclose = () => console.log("❌ WebSocket disconnected");

    socket.onmessage = async (message) => {
      const data = JSON.parse(message.data);
      console.log("📩 Received WebSocket message:", data);

      switch (data.type) {
        case "offer":
          console.log("📩 Received Offer, handling it...");
          await handleOffer(data.offer);
          break;
        case "answer":
          console.log("📩 Received Answer, handling it...");
          await handleAnswer(data.answer);
          break;
        case "candidate":
          handleCandidate(data.candidate);
          break;
        default:
          console.warn("⚠️ Unknown message type:", data.type);
      }
    };

    setWs(socket);
    return () => {
      socket.close();
      peerConnectionRef.current?.close();
    };
  }, []);

  useEffect(() => {
    if (remoteVideoRef.current && remoteStream) {
      console.log("📡 Updating remote video element");
      remoteVideoRef.current.srcObject = remoteStream;
      remoteVideoRef.current.play().catch((e) => console.error("🚨 Video play error:", e));
    }
  }, [remoteStream]);

  const initializePeerConnection = async () => {
    if (peerConnectionRef.current) {
      console.warn("⚠️ PeerConnection already exists, skipping init");
      return;
    }

    peerConnectionRef.current = new RTCPeerConnection({
      iceServers: [{ urls: "stun:stun.l.google.com:19302" }],
    });

    peerConnectionRef.current.ontrack = (event) => {
      console.log("🎥 Remote track received", event.streams);

      if (event.streams.length > 0) {
        console.log("📺 Assigning remote stream");

        if (remoteVideoRef.current) {
          setRemoteStream(event.streams[0]);
        }
      } else {
        console.warn("⚠️ No remote streams received");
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

  const handleCandidate = async (candidate: RTCIceCandidateInit) => {
    if (peerConnectionRef.current) {
      if (peerConnectionRef.current.remoteDescription && peerConnectionRef.current.remoteDescription.type) {
        console.log("📩 Adding ICE Candidate", candidate);
        try {
          await peerConnectionRef.current.addIceCandidate(new RTCIceCandidate(candidate));
        } catch (error) {
          console.warn("⚠️ Failed to add ICE candidate:", error);
        }
      } else {
        console.log("⏳ Queuing ICE Candidate until remote description is set");
        pendingCandidatesRef.current.push(candidate);
      }
    }
  };

  const processPendingCandidates = async () => {
    if (!peerConnectionRef.current || !peerConnectionRef.current.remoteDescription) {
      console.warn("⚠️ Cannot process ICE candidates - Remote description is missing!");
      return;
    }

    while (pendingCandidatesRef.current.length > 0) {
      const candidate = pendingCandidatesRef.current.shift();
      if (candidate) {
        console.log("📩 Processing queued ICE Candidate:", candidate);
        try {
          await peerConnectionRef.current.addIceCandidate(new RTCIceCandidate(candidate));
        } catch (error) {
          console.warn("⚠️ Failed to add queued ICE candidate:", error);
        }
      }
    }
  };

  const startCall = async () => {
    console.log("📞 Starting call...");
    await initializePeerConnection();

    if (!peerConnectionRef.current) {
      console.warn("❌ PeerConnection not initialized!");
      return;
    }

    const offer = await peerConnectionRef.current.createOffer();
    await peerConnectionRef.current.setLocalDescription(offer);

    console.log("📡 Sending Offer:", offer);
    ws?.send(JSON.stringify({ type: "offer", offer }));
  };

  const handleOffer = async (offer: RTCSessionDescriptionInit) => {
    console.log("🔁 Received offer from User 1, sending answer...");
    await initializePeerConnection();

    if (!peerConnectionRef.current) return;

    await peerConnectionRef.current.setRemoteDescription(new RTCSessionDescription(offer));
    console.log("✅ Remote Description Set by User 2:", peerConnectionRef.current.remoteDescription);
    processPendingCandidates();

    const answer = await peerConnectionRef.current.createAnswer();
    await peerConnectionRef.current.setLocalDescription(answer);

    console.log("📡 Sending Answer from User 2:", answer); // Log answer before sending
    ws?.send(JSON.stringify({ type: "answer", answer }));
  };

  const handleAnswer = async (answer: RTCSessionDescriptionInit) => {
    console.log("🔁 Received answer from User 2, setting remote description...");
    await peerConnectionRef.current?.setRemoteDescription(new RTCSessionDescription(answer));
    console.log("✅ Remote Description Set by User 1:", peerConnectionRef.current?.remoteDescription);
  };

  return (
    <div>
      <h2>🎥 WebRTC Video Chat</h2>
      <div style={{ display: "flex", gap: "10px" }}>
        <video
          ref={localVideoRef}
          autoPlay
          playsInline
          muted
          style={{ width: "45%", border: "2px solid black" }}
        />
        <video
          ref={remoteVideoRef}
          autoPlay
          playsInline
          style={{ width: "45%", border: "2px solid red" }}
        />
      </div>
      <button onClick={startCall}>Start Call</button>
    </div>
  );
};

export default VideoChat;
