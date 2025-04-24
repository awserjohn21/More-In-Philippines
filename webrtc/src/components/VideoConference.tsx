import React, { useEffect, useRef, useState } from "react";
import { useParams } from "react-router-dom";

const VideoChat: React.FC = () => {
    const { room } = useParams();
    const socketRef = useRef<WebSocket | null>(null);
    const peerConnections = useRef<Record<string, RTCPeerConnection>>({});
    const remoteStreams = useRef<Record<string, MediaStream>>({});
    const localStream = useRef<MediaStream | null>(null);
    const localVideoRef = useRef<HTMLVideoElement>(null);
    const myId = useRef<string>(Math.random().toString(36).substr(2, 9));
    const [remoteVideoElements, setRemoteVideoElements] = useState<Record<string, MediaStream>>({});

    useEffect(() => {
        console.log("🛰️ Connecting to WebSocket...");
        const ws = new WebSocket(`ws://localhost:6969/ws/${room}`);
        socketRef.current = ws;

        navigator.mediaDevices.getUserMedia({ video: true, audio: true })
            .then(stream => {
                console.log("📷 Got local media stream.");
                localStream.current = stream;
                if (localVideoRef.current) localVideoRef.current.srcObject = stream;
            })
            .catch(err => {
                console.error("❌ Failed to get local stream:", err);
            });

        ws.onopen = () => {
            console.log("✅ WebSocket connection opened");
            ws.send(JSON.stringify({ type: "join", room, from: myId.current }));
        };

        ws.onmessage = async (event) => {
            const message = JSON.parse(event.data);
            const { from, type, offer, answer, candidate } = message;

            if (from === myId.current) return;

            console.log(`📩 Message received from ${from}:`, message);

            switch (type) {
                case "join":
                    console.log(`👋 User joined: ${from}`);
                    await createPeerConnection(from, true);
                    break;
                case "offer":
                    console.log(`📨 Offer received from ${from}`);
                    await createPeerConnection(from, false, offer);
                    break;
                case "answer":
                    console.log(`📬 Answer received from ${from}`);
                    await peerConnections.current[from]?.setRemoteDescription(new RTCSessionDescription(answer));
                    break;
                case "ice-candidate":
                    console.log(`❄️ ICE Candidate received from ${from}`);
                    await peerConnections.current[from]?.addIceCandidate(new RTCIceCandidate(candidate));
                    break;
                default:
                    console.warn(`⚠️ Unknown message type: ${type}`);
            }
        };

        ws.onclose = () => console.log("🔌 WebSocket closed");
        ws.onerror = (err) => console.error("❗ WebSocket error:", err);

        return () => {
            ws.close();
            console.log("🧹 Cleanup: WebSocket connection closed");
        };
    }, [room]);

    const createPeerConnection = async (peerId: string, isInitiator: boolean, offer?: RTCSessionDescriptionInit) => {
        console.log(`🔧 Creating peer connection with ${peerId} | Initiator: ${isInitiator}`);
        const pc = new RTCPeerConnection({
            iceServers: [{ urls: "stun:stun.l.google.com:19302" }]
        });

        peerConnections.current[peerId] = pc;

        localStream.current?.getTracks().forEach(track => {
            console.log(`🎙️ Adding local track to ${peerId}`, track);
            pc.addTrack(track, localStream.current!);
        });

        pc.onicecandidate = (event) => {
            if (event.candidate) {
                console.log(`📤 Sending ICE Candidate to ${peerId}`);
                socketRef.current?.send(JSON.stringify({
                    type: "ice-candidate",
                    to: peerId,
                    from: myId.current,
                    candidate: event.candidate
                }));
            }
        };

        pc.ontrack = (event) => {
            console.log(`🎥 Track received from ${peerId}`, event.track);
            if (!remoteStreams.current[peerId]) {
                remoteStreams.current[peerId] = new MediaStream();
            }

            remoteStreams.current[peerId].addTrack(event.track);

            setRemoteVideoElements(prev => {
                console.log(`🆕 Updating video stream for ${peerId}`);
                return { ...prev, [peerId]: remoteStreams.current[peerId] };
            });
        };

        if (isInitiator) {
            const offer = await pc.createOffer();
            await pc.setLocalDescription(offer);
            console.log(`📤 Sending offer to ${peerId}`);
            socketRef.current?.send(JSON.stringify({
                type: "offer",
                to: peerId,
                from: myId.current,
                offer
            }));
        } else if (offer) {
            await pc.setRemoteDescription(new RTCSessionDescription(offer));
            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);
            console.log(`📤 Sending answer to ${peerId}`);
            socketRef.current?.send(JSON.stringify({
                type: "answer",
                to: peerId,
                from: myId.current,
                answer
            }));
        }
    };

    return (
        <div style={{ textAlign: "center" }}>
            <h2>WebRTC Mesh Video Chat</h2>
            <p>🆔 Your ID: <code>{myId.current}</code></p>

            <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: "10px" }}>
                <video ref={localVideoRef} autoPlay playsInline muted style={{ width: "80%", maxWidth: "400px", border: "2px solid black" }} />
            </div>

            <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "center", gap: "10px", marginTop: "20px" }}>
                {Object.entries(remoteVideoElements).map(([peerId, stream]) => (
                    <video
                        key={peerId}
                        autoPlay
                        playsInline
                        style={{ width: "40%", maxWidth: "400px", border: "2px solid gray" }}
                        ref={(el) => {
                            if (el && el.srcObject !== stream) {
                                console.log(`🔗 Attaching stream to video element for ${peerId}`);
                                el.srcObject = stream;
                            }
                        }}
                    />
                ))}
            </div>
        </div>
    );
};

export default VideoChat;
