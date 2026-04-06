import React, { useEffect } from "react";
import { useParams } from "react-router-dom";
import Peer from "peerjs";
import { v4 as uuidv4 } from "uuid";
import { Container, Row, Col } from "react-bootstrap";
import { useCallTypes } from "../States/GlobalTypes";
import { WS_URL_PEER } from "../../config/api";
import { stopAllLocalMediaTracks } from "../Utils/MediaTrackUtils";


/** Video conference UI: WebSocket + PeerJS signaling, getUserMedia, and attach local/remote streams to video elements. */
const VideoChat: React.FC = () => {
  const { room } = useParams();

  const {
    /** Reference to the local video element. */
    localVideoRef,
    /** List of peer IDs for remote participants. */
    remotePeerIds,
    /** Reference to the local media stream. */
    localStreamRef,
    /** Map of video elements for remote peers. */
    videoRefs,
    /** The local peer's unique identifier. */
    localPeerId,
    /** Reference to the PeerJS instance. */
    peerRef,
    /** Reference to the signaling WebSocket. */
    socketRef,
    setRemotePeerIds,
    setLocalPeerId,
    setPeers,
  } = useCallTypes();

  // const verifyAdmin = async (): Promise<boolean> => {
  //   try {
  //     const response = await api.get(`/api/verify`);
  //     console.log("Admin verification successful:", response.data);
  //     return response.data.role === "lawyer";
  //   } catch (error) {
  //     console.error("Admin verification failed:", error);
  //     return false;
  //   }
  // };


  /** Sends a string message over the signaling WebSocket if it is open. */
  const sendMessage = (message: string) => {
    if (socketRef.current?.readyState === WebSocket.OPEN) {
      console.log("📤 WS →", message);
      socketRef.current.send(message);
    } else {
      console.warn("⚠️ WS not open, drop →", message);
    }
  };

  /** Sets up WebSocket and PeerJS, gets local stream, handles new-user and call/answer; cleanup on unmount stops media and closes connections. */
  useEffect(() => {
    // Stop any existing stream from a previous run (e.g. React Strict Mode double-mount)
    // so we never leave orphaned tracks keeping the camera/mic on.
    stopAllLocalMediaTracks();

    // const init = async () => {
    //   if (role === "lawyer") {
    //     const isAdmin = await verifyAdmin();
    //     if (!isAdmin) {
    //       alert("Invalid admin access. Redirecting...");
    //       navigate("/");
    //       return;
    //     }
    //   }
    // };

    // init();
    const ws = new WebSocket(`${WS_URL_PEER}/ws/${room}`);
    socketRef.current = ws;

    ws.onopen = () => console.log("✅ WS connected");
    ws.onerror = e => console.error("🛑 WS error", e);
    ws.onclose = () => console.log("❌ WS closed");

    const myPeerId = uuidv4(); // 🎯 custom UUID
    const peer = new Peer(myPeerId, {
      host: "192.168.1.105",
      port: 9000,
      path: "/peerjs",
      // secure: true,
      debug: 3,
    });
    peerRef.current = peer;

    peer.on("open", id => {
      console.log("✅ PeerJS open:", id);
      setLocalPeerId(id);
      sendMessage(JSON.stringify({ type: "join", room, peerId: id }));
    });

    peer.on("call", call => {
      console.log("📞 peer.on('call') from", call.peer);

      /** Retries until local stream is available, then answers the call and attaches remote stream. */
      const waitForLocalStream = () => {
        if (localStreamRef?.current) {
          console.log("✅ Local stream available, answering call from", call.peer);
          call.answer(localStreamRef.current);

          call.on("stream", (remoteStream: MediaStream) => {
            console.log("📡 peer.on('stream') from", call.peer);
            attachStream(call.peer, remoteStream);
          });

          call.on("error", err => console.error("🛑 incoming call err", err));
          setPeers(prev => ({ ...prev, [call.peer]: call }));
          setRemotePeerIds(ids => Array.from(new Set([...ids, call.peer])));
        } else {
          console.warn("⚠️ Waiting for local stream to answer call from", call.peer);
          setTimeout(waitForLocalStream, 200);
        }
      };

      waitForLocalStream();
    });


    navigator.mediaDevices.getUserMedia({ video: true, audio: true })
      .then(stream => {
        // If ref already had a stream (e.g. Strict Mode), stop it so we don't leave tracks running
        const existing = localStreamRef.current;
        if (existing) {
          existing.getTracks().forEach((t) => t.stop());
        }
        localStreamRef.current = stream;

        if (localVideoRef.current) {
          localVideoRef.current.srcObject = stream;
          localVideoRef.current.muted = true;
          localVideoRef.current.play().catch(console.warn);
        }

        ws.onmessage = ev => {
          const msg = JSON.parse(ev.data);
          const { type, from } = msg;
          console.log("📩 WS ←", msg);

          if (type !== "new-user") return;

          if (!peerRef.current || from === peerRef.current.id) {
            console.log("⏭ ignoring self");
            return;
          }

          const isAlreadyCalling = Object.keys(peerRef.current.connections || {}).includes(from);
          if (isAlreadyCalling) {
            console.log("⏭ already connected to", from);
            return;
          }

          console.log("📞 calling new-peer", from);
          const call = peerRef.current.call(from, stream);
          call.on("stream", (remoteStream: MediaStream) => {
            console.log("📡 outbound call stream from", from);
            attachStream(from, remoteStream);
          });
          call.on("error", (err: Error) => console.error("🛑 outgoing call err", err));
          call.on("close", () => console.log("❌ call closed with", from));

          setPeers(prev => ({ ...prev, [from]: call }));
          setRemotePeerIds(ids => Array.from(new Set([...ids, from])));
        };
      })
      .catch(err => console.error("🛑 getUserMedia failed:", err));

    return () => {
      console.log("🧹 cleanup");
      // Always stop camera/mic on unmount (use central helper so we clear store ref)
      stopAllLocalMediaTracks();
      if (peerRef?.current) {
        peerRef.current.destroy();
        peerRef.current = null;
      }
      if (socketRef?.current) {
        socketRef.current.close();
        socketRef.current = null;
      }
    };
  }, [room]);

  /** Assigns the remote MediaStream to the video element for peerId; retries until the ref is mounted. */
  const attachStream = (peerId: string, stream: MediaStream) => {
    /** Retries until video element for peerId exists, then sets srcObject and plays. */
    const tryAttach = () => {
      const videoEl = videoRefs.current?.[peerId];
      if (videoEl) {
        console.log("🎥 attachStream for", peerId);
        videoEl.srcObject = stream;
        videoEl.play().catch(console.warn);
      } else {
        setTimeout(tryAttach, 200);
      }
    };
    tryAttach();
  };

  return (
    <Container>
      <Row>
        <Col className="d-flex flex-column align-items-center">
          <p>My PeerID: {localPeerId}</p>
          <video
            ref={localVideoRef}
            autoPlay
            playsInline
            style={{ width: "100%", maxWidth: "360px", border: "2px solid green" }}
          />
        </Col>
      </Row>

      {/* <Row className="text-center">
        <Col>
        <button onClick={() => handleEndCall(room, role, navigate, clearYjsContent, leaveRoom)} className="btn btn-danger">
          End Call 
        </button>
        </Col>
      </Row> */}

      <Row>
        {remotePeerIds.map((peerId) => (
          <Col xs={12} sm={6} md={4} lg={3} className="mb-4" key={peerId}>
            <p>PeerID: {peerId}</p>
            <video
              ref={(el) => {
                videoRefs.current = videoRefs.current || {};
                videoRefs.current[peerId] = el;
              }}
              autoPlay
              playsInline
              style={{ width: "100%", border: "2px solid red" }}
            />
          </Col>
        ))}
      </Row>
    </Container>
  );
};

export default VideoChat;
