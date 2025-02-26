import { useEffect, useRef, useState } from "react";
import Peer from "peerjs";

interface VideoConferenceProps {
  sessionKey: string; // The unique session ID
}

const VideoConference: React.FC<VideoConferenceProps> = ({ sessionKey }) => {
  const [peerId, setPeerId] = useState("");
  const [remotePeerId, setRemotePeerId] = useState("");
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const peerInstance = useRef<Peer | null>(null);

  useEffect(() => {
    const uniquePeerId = `${sessionKey}-${Math.random().toString(36).substr(2, 6)}`;
    
    const peer = new Peer(uniquePeerId, {
      host: "localhost", // Change this if using a remote PeerJS server
      port: 9000,
      path: "/",
    });
  
    peerInstance.current = peer;
    setPeerId(uniquePeerId);
  
    peer.on("open", (id) => {
      console.log("My Peer ID:", id);
      checkForPeers(peer);
    });
  
    // ✅ Initialize Local Video Stream
    navigator.mediaDevices.getUserMedia({ video: true, audio: true })
      .then((stream) => {
        if (localVideoRef.current) {
          localVideoRef.current.srcObject = stream;
        }
      })
      .catch((error) => {
        console.error("Error accessing media devices:", error);
      });
  
    // ✅ Handle Incoming Calls
    peer.on("call", (call) => {
      navigator.mediaDevices.getUserMedia({ video: true, audio: true })
        .then((stream) => {
          if (localVideoRef.current) localVideoRef.current.srcObject = stream;
  
          call.answer(stream); // Answer call with own stream
  
          call.on("stream", (remoteStream) => {
            console.log("Receiving remote stream...");
            if (remoteVideoRef.current) remoteVideoRef.current.srcObject = remoteStream;
          });
        })
        .catch((error) => {
          console.error("Error accessing media devices for incoming call:", error);
        });
    });
  
    return () => peer.destroy();
  }, [sessionKey]);
  const checkForPeers = (peer: Peer) => {
    setTimeout(() => {
      peer.listAllPeers((peers) => {
        const otherPeer = peers.find((p) => p.startsWith(sessionKey) && p !== peerId);
        if (otherPeer) {
          console.log("Found remote peer:", otherPeer);
          setRemotePeerId(otherPeer);
          startCall(otherPeer);
        }
      });
    }, 2000); // Delay to allow other peer to connect
  };

  const startCall = (targetPeerId: string) => {
    navigator.mediaDevices.getUserMedia({ video: true, audio: true })
      .then((stream) => {
        if (localVideoRef.current) localVideoRef.current.srcObject = stream;
  
        const call = peerInstance.current?.call(targetPeerId, stream);
        
        call?.on("stream", (remoteStream) => {
          console.log("Receiving remote stream in caller...");
          if (remoteVideoRef.current) remoteVideoRef.current.srcObject = remoteStream;
        });
  
        call?.on("error", (err) => {
          console.error("Call Error:", err);
        });
      })
      .catch((error) => {
        console.error("Error accessing media devices for outgoing call:", error);
      });
  };
  

  return (
    <div style={{ textAlign: "center" }}>
      <h2>WebRTC Video Conference</h2>
      <p>Your Peer ID: <strong>{peerId}</strong></p>
      <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: "10px" }}>
        <video ref={localVideoRef} autoPlay playsInline muted style={{ width: "80%", maxWidth: "400px", border: "2px solid black" }} />
        <video ref={remoteVideoRef} autoPlay playsInline style={{ width: "80%", maxWidth: "400px", border: "2px solid black" }} />
      </div>
    </div>
  );
  
};

export default VideoConference;
