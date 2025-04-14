import React, { useEffect, useRef } from "react";
import { useParams } from "react-router-dom";

const VideoChat: React.FC = () => {
    const { room } = useParams();
    const socketRef = useRef<WebSocket | null>(null);
    const peerConnectionRef = useRef<RTCPeerConnection | null>(null);
    const localVideoRef = useRef<HTMLVideoElement>(null);
    const remoteVideoRef = useRef<HTMLVideoElement>(null);
    const pendingCandidatesRef = useRef<RTCIceCandidateInit[]>([]);

    useEffect(() => {
        socketRef.current = new WebSocket(`ws://localhost:6969/ws/${room}`);
        const ws = socketRef.current;

        const pc = new RTCPeerConnection({
            iceServers: [{ urls: "stun:stun.l.google.com:19302" }]
        });
        peerConnectionRef.current = pc;

        pc.onicecandidate = event => {
            if (event.candidate) {
                ws.send(JSON.stringify({ type: "ice-candidate", candidate: event.candidate }));
            }
        };

        pc.ontrack = event => {
            if (remoteVideoRef.current) {
                remoteVideoRef.current.srcObject = event.streams[0];
            }
        };

        ws.onopen = async () => {
            const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });

            if (localVideoRef.current) {
                localVideoRef.current.srcObject = stream;
            }

            stream.getTracks().forEach(track => {
                pc.addTrack(track, stream);
            });

            const offer = await pc.createOffer();
            await pc.setLocalDescription(offer);
            ws.send(JSON.stringify({ type: "offer", offer }));
        };

        ws.onmessage = async (event) => {
            const data = JSON.parse(event.data);
            if (!peerConnectionRef.current) return;

            if (data.type === "offer") {
                const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
                if (localVideoRef.current) {
                    localVideoRef.current.srcObject = stream;
                }
                stream.getTracks().forEach(track => {
                    peerConnectionRef.current!.addTrack(track, stream);
                });

                await peerConnectionRef.current.setRemoteDescription(new RTCSessionDescription(data.offer));
                while (pendingCandidatesRef.current.length > 0) {
                    const candidate = pendingCandidatesRef.current.shift();
                    if (candidate) {
                        await peerConnectionRef.current.addIceCandidate(new RTCIceCandidate(candidate));
                    }
                }
                const answer = await peerConnectionRef.current.createAnswer();
                await peerConnectionRef.current.setLocalDescription(answer);
                socketRef.current?.send(JSON.stringify({ type: "answer", answer }));
            }

            if (data.type === "answer") {
                await peerConnectionRef.current.setRemoteDescription(new RTCSessionDescription(data.answer));
                while (pendingCandidatesRef.current.length > 0) {
                    const candidate = pendingCandidatesRef.current.shift();
                    if (candidate) {
                        await peerConnectionRef.current.addIceCandidate(new RTCIceCandidate(candidate));
                    }
                }
            }

            if (data.type === "ice-candidate") {
                if (!peerConnectionRef.current.remoteDescription) {
                    pendingCandidatesRef.current.push(data.candidate);
                } else {
                    await peerConnectionRef.current.addIceCandidate(new RTCIceCandidate(data.candidate));
                }
            }
        };

        return () => {
            ws.close();
            peerConnectionRef.current?.close();
        };
    }, []);

    return (
        <div style={{ textAlign: "center" }}>
            <h2>WebRTC Video Conference</h2>
            <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: "10px" }}>
                <video ref={localVideoRef} autoPlay playsInline muted style={{ width: "80%", maxWidth: "400px", border: "2px solid black" }} />
                <video ref={remoteVideoRef} autoPlay playsInline style={{ width: "80%", maxWidth: "400px", border: "2px solid black" }} />
            </div>
        </div>
    );
};

export default VideoChat;
