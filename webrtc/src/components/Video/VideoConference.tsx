import React, { useEffect, useRef } from "react";
import { useParams } from "react-router-dom";
import Peer from "peerjs";
import { v4 as uuidv4 } from "uuid";
import { Container, Row, Col } from "react-bootstrap";
import { useCallTypes } from "../States/GlobalTypes";
import { PEER_CONFIG, PRESENCE_WS_URL } from "../../config/api";
import { stopAllLocalMediaTracks } from "../Utils/MediaTrackUtils";
import { showAlert } from "../Utils/AlertContext";

interface VideoChatProps {
  displayName: string;
}

interface PresenceMessage {
  type: string;
  from?: string;
  displayName?: string;
  message?: string;
  participants?: Record<string, string>;
}

/** Video conference UI: WebSocket + PeerJS signaling, getUserMedia, and attach local/remote streams to video elements. */
const VideoChat: React.FC<VideoChatProps> = ({ displayName }) => {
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
    participants,
    upsertParticipant,
    removeParticipant,
    clearParticipants,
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


  const wsReadyRef = useRef(false);
  const openPeerIdRef = useRef<string | null>(null);
  const peerReadyRef = useRef(false);
  const hasSentJoinRef = useRef(false);
  const pendingPeerIdsRef = useRef<Set<string>>(new Set());
  const joinRetryTimerRef = useRef<number | null>(null);
  const joinRetryCountRef = useRef(0);

  /** Calls a newly discovered peer once local stream is ready and no active connection exists. */
  const callPeerIfReady = (peerId: string, stream: MediaStream) => {
    if (!peerRef.current || !peerReadyRef.current) {
      pendingPeerIdsRef.current.add(peerId);
      return;
    }

    const isAlreadyCalling = Object.keys(peerRef.current.connections || {}).includes(peerId);
    if (isAlreadyCalling) {
      console.log("⏭ already connected to", peerId);
      return;
    }

    console.log("📞 calling new-peer", peerId);
    const call = peerRef.current.call(peerId, stream);
    call.on("stream", (remoteStream: MediaStream) => {
      console.log("📡 outbound call stream from", peerId);
      attachStream(peerId, remoteStream);
    });
    call.on("error", (err: Error) => console.error("🛑 outgoing call err", err));
    call.on("close", () => console.log("❌ call closed with", peerId));

    setPeers(prev => ({ ...prev, [peerId]: call }));
    setRemotePeerIds(ids => Array.from(new Set([...ids, peerId])));
  };

  /** Sends the websocket join payload exactly once when both websocket and peer id are ready. */
  const trySendJoin = () => {
    if (hasSentJoinRef.current || !room || !openPeerIdRef.current || !wsReadyRef.current) {
      return;
    }

    const ws = socketRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      return;
    }

    const joinPayload = JSON.stringify({
      type: "join",
      room,
      peerId: openPeerIdRef.current,
      displayName: displayName || "Participant",
    });

    console.log("📤 WS →", joinPayload);
    ws.send(joinPayload);
    hasSentJoinRef.current = true;
  };

  /** Sends/resents join payload as long as websocket and local peer id are available. */
  const forceSendJoin = () => {
    if (!room || !openPeerIdRef.current || !wsReadyRef.current) {
      return;
    }

    const ws = socketRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      return;
    }

    const joinPayload = JSON.stringify({
      type: "join",
      room,
      peerId: openPeerIdRef.current,
      displayName: displayName || "Participant",
    });

    console.log("📤 WS → (reannounce)", joinPayload);
    ws.send(joinPayload);
  };

  /** Sets up WebSocket and PeerJS, gets local stream, handles new-user and call/answer; cleanup on unmount stops media and closes connections. */
  useEffect(() => {
    // Stop any existing stream from a previous run (e.g. React Strict Mode double-mount)
    // so we never leave orphaned tracks keeping the camera/mic on.
    stopAllLocalMediaTracks();
    // Clear any stale participant entries from previous mounts (e.g. StrictMode remounts).
    clearParticipants();

    // const init = async () => {
    //   if (role === "lawyer") {
    //     const isAdmin = await verifyAdmin();
    //     if (!isAdmin) {
    //       showAlert("Invalid admin access. Redirecting...", "warning");
    //       navigate("/");
    //       return;
    //     }
    //   }
    // };

    // init();
    const ws = new WebSocket(`${PRESENCE_WS_URL}/ws/${room}`);
    socketRef.current = ws;

    ws.onopen = () => {
      wsReadyRef.current = true;
      console.log("✅ WS connected");
      trySendJoin();

      // Re-announce join briefly to recover from missed early presence broadcasts.
      if (joinRetryTimerRef.current) {
        window.clearInterval(joinRetryTimerRef.current);
      }
      joinRetryCountRef.current = 0;
      joinRetryTimerRef.current = window.setInterval(() => {
        if (Object.keys(participants).length > 1 || joinRetryCountRef.current >= 5) {
          if (joinRetryTimerRef.current) {
            window.clearInterval(joinRetryTimerRef.current);
            joinRetryTimerRef.current = null;
          }
          return;
        }

        joinRetryCountRef.current += 1;
        forceSendJoin();
      }, 1500);
    };
    ws.onerror = e => console.error("🛑 WS error", e);
    ws.onclose = () => {
      wsReadyRef.current = false;
      console.log("❌ WS closed");
    };

    // Attach message listener immediately so early presence events are never lost.
    ws.onmessage = ev => {
      const msg: PresenceMessage = JSON.parse(ev.data);
      const { type, from } = msg;
      console.log("📩 WS ←", msg);

      if (type === "room-full") {
        showAlert(msg.message || "Room is full", "warning");
        ws.close();
        return;
      }

      if (type === "room-participants") {
        const snapshot = msg.participants || {};
        clearParticipants();
        Object.entries(snapshot).forEach(([peerId, name]) => {
          upsertParticipant(peerId, name || "Participant");
        });

        if (joinRetryTimerRef.current && Object.keys(snapshot).length > 1) {
          window.clearInterval(joinRetryTimerRef.current);
          joinRetryTimerRef.current = null;
        }
        return;
      }

      if (type === "user-left" && from) {
        removeParticipant(from);
        setRemotePeerIds(ids => ids.filter((id) => id !== from));
        setPeers(prev => {
          const nextPeers = { ...prev };
          const connection = nextPeers[from] as { close?: () => void } | undefined;
          try {
            connection?.close?.();
          } catch (err) {
            console.warn("Failed closing call for departed peer", err);
          }
          delete nextPeers[from];
          return nextPeers;
        });
        pendingPeerIdsRef.current.delete(from);
        return;
      }

      if (type !== "new-user") return;

      if (!from) {
        console.warn("⚠️ Ignoring new-user message without sender id");
        return;
      }

      if (from === openPeerIdRef.current) {
        console.log("⏭ ignoring self");
        return;
      }

      upsertParticipant(from, msg.displayName || "Participant");

      if (joinRetryTimerRef.current) {
        window.clearInterval(joinRetryTimerRef.current);
        joinRetryTimerRef.current = null;
      }

      const stream = localStreamRef.current;
      if (!stream || !peerReadyRef.current) {
        pendingPeerIdsRef.current.add(from);
        return;
      }

      callPeerIfReady(from, stream);
    };

    const myPeerId = uuidv4(); // 🎯 custom UUID
    // Register a provisional local presence identity immediately so websocket presence is not blocked
    // by PeerJS startup timing.
    setLocalPeerId(myPeerId);
    openPeerIdRef.current = myPeerId;
    upsertParticipant(myPeerId, displayName || "Participant");

    const peer = new Peer(myPeerId, {
      ...PEER_CONFIG,
      debug: 3,
    });
    peerRef.current = peer;

    peer.on("open", id => {
      console.log("✅ PeerJS open:", id);
      if (id !== myPeerId) {
        console.warn("⚠️ PeerJS id mismatch", { expected: myPeerId, actual: id });
      }
      peerReadyRef.current = true;
      trySendJoin();

      const readyStream = localStreamRef.current;
      if (readyStream) {
        pendingPeerIdsRef.current.forEach((peerId) => {
          callPeerIfReady(peerId, readyStream);
        });
        pendingPeerIdsRef.current.clear();
      }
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

        pendingPeerIdsRef.current.forEach((peerId) => {
          callPeerIfReady(peerId, stream);
        });
        pendingPeerIdsRef.current.clear();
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
      if (joinRetryTimerRef.current) {
        window.clearInterval(joinRetryTimerRef.current);
        joinRetryTimerRef.current = null;
      }
      joinRetryCountRef.current = 0;
      if (openPeerIdRef.current) {
        removeParticipant(openPeerIdRef.current);
      }
      wsReadyRef.current = false;
      peerReadyRef.current = false;
      openPeerIdRef.current = null;
      hasSentJoinRef.current = false;
      pendingPeerIdsRef.current.clear();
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

      <Row className="mt-3">
        <Col>
          <div className="p-2 border rounded">
            <strong>Participants ({Object.keys(participants).length})</strong>
            {Object.entries(participants).length === 0 ? (
              <p className="mb-0 mt-2 text-muted">Waiting for participants...</p>
            ) : (
              <ul className="mb-0 mt-2">
                {Object.entries(participants).map(([peerId, name]) => (
                  <li key={peerId}>{name}</li>
                ))}
              </ul>
            )}
          </div>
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
