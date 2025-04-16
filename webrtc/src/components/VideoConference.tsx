import React, { useEffect, useRef } from "react";
import { useParams } from "react-router-dom";

const VideoChat: React.FC = () => {
    const { room } = useParams();
    const socketRef = useRef<WebSocket | null>(null);
    const localStreamRef = useRef<MediaStream | null>(null);
    const peerConnections = useRef<Record<string, RTCPeerConnection>>({});
    const localVideoRef = useRef<HTMLVideoElement>(null);
    const remoteVideosRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        const socket = new WebSocket(`ws://localhost:6969/ws/${room}`);
        socketRef.current = socket;

        const iceServers = {
            iceServers: [{ urls: "stun:stun.l.google.com:19302" }]
        };

        // Handle local media
        navigator.mediaDevices.getUserMedia({ video: true, audio: true })
            .then(stream => {
                localStreamRef.current = stream;
                if (localVideoRef.current) {
                    localVideoRef.current.srcObject = stream;
                }
            });

        // Message handler
        socket.onmessage = async (event) => {
            const data = JSON.parse(event.data);

            switch (data.type) {
                case "new-peer":
                    await createOffer(data.id);
                    break;

                case "offer":
                    await handleOffer(data.id, data.offer);
                    break;

                case "answer":
                    await handleAnswer(data.id, data.answer);
                    break;

                case "ice-candidate":
                    await handleCandidate(data.id, data.candidate);
                    break;
            }
        };

        // Offer logic
        const createOffer = async (peerId: string) => {
            const pc = createPeerConnection(peerId);
            const offer = await pc.createOffer();
            await pc.setLocalDescription(offer);
            socket.send(JSON.stringify({ type: "offer", id: peerId, offer }));
        };

        const handleOffer = async (peerId: string, offer: RTCSessionDescriptionInit) => {
            const pc = createPeerConnection(peerId);
            await pc.setRemoteDescription(new RTCSessionDescription(offer));

            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);

            socket.send(JSON.stringify({ type: "answer", id: peerId, answer }));
        };

        const handleAnswer = async (peerId: string, answer: RTCSessionDescriptionInit) => {
            const pc = peerConnections.current[peerId];
            if (pc) {
                await pc.setRemoteDescription(new RTCSessionDescription(answer));
            }
        };

        const handleCandidate = async (peerId: string, candidate: RTCIceCandidateInit) => {
            const pc = peerConnections.current[peerId];
            if (pc) {
                await pc.addIceCandidate(new RTCIceCandidate(candidate));
            }
        };

        const createPeerConnection = (peerId: string) => {
            if (peerConnections.current[peerId]) return peerConnections.current[peerId];

            const pc = new RTCPeerConnection(iceServers);

            pc.onicecandidate = event => {
                if (event.candidate) {
                    socket.send(JSON.stringify({
                        type: "ice-candidate",
                        id: peerId,
                        candidate: event.candidate
                    }));
                }
            };

            pc.ontrack = event => {
                addRemoteVideo(peerId, event.streams[0]);
            };

            if (localStreamRef.current) {
                localStreamRef.current.getTracks().forEach(track => {
                    pc.addTrack(track, localStreamRef.current!);
                });
            }

            peerConnections.current[peerId] = pc;
            return pc;
        };

        const addRemoteVideo = (peerId: string, stream: MediaStream) => {
            const video = document.createElement("video");
            video.srcObject = stream;
            video.autoplay = true;
            video.playsInline = true;
            video.setAttribute("data-peer-id", peerId);
            video.style.width = "80%";
            video.style.maxWidth = "400px";
            video.style.border = "2px solid black";
            remoteVideosRef.current?.appendChild(video);
        };

        const cleanup = () => {
            Object.values(peerConnections.current).forEach(pc => pc.close());
            peerConnections.current = {};
            socket.close();
        };

        return cleanup;
    }, [room]);

    return (
        <div style={{ textAlign: "center" }}>
            <h2>Multi-User WebRTC Video Conference</h2>
            <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: "10px" }}>
                <video ref={localVideoRef} autoPlay playsInline muted style={{ width: "80%", maxWidth: "400px", border: "2px solid green" }} />
                <div ref={remoteVideosRef} style={{ display: "flex", flexWrap: "wrap", justifyContent: "center", gap: "10px" }} />
            </div>
        </div>
    );
};

export default VideoChat;
