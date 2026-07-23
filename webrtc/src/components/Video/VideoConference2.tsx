// VideoChat.tsx
import React, { useEffect, useRef, useState } from "react";
import { useParams, useNavigate, useLocation } from "react-router-dom";
import { Container, Row, Col } from "react-bootstrap";
import api from "../Utils/apiClient";
import { leaveRoom } from '../Utils/RoomUtils';
import { useQuillState } from "../States/QuillStates";
import { showAlert } from "../Utils/AlertContext";

// Nostr Dev Kit
import NDK, { NDKEvent, NDKFilter, NDKPrivateKeySigner } from "@nostr-dev-kit/ndk";

const RELAYS = [
  "wss://relay.damus.io",
  "wss://nostr-pub.wellorder.net",
  "ws://192.168.1.216:7777",
  // add other relays you trust
];

const SIGNAL_KIND = 30000; // custom kind for signaling
const ICE_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: "stun:stun.l.google.com:19302" }
  ]
};

type PeerConnectionMap = { [peerId: string]: RTCPeerConnection };
type StreamMap = { [peerId: string]: MediaStream | null };

// <<<--- Set your hardcoded private key here (hex or bech32) ---<<<
const HARD_CODED_PRIVATE_KEY = "A51594F9F12CDD0E65E99A0E599E74E63E60C00F17486C9C110A11C5497D215D";

/** Video conference using Nostr (NDK) for signaling and native WebRTC; admin verification, join/offer/answer/ICE. */
const VideoChat: React.FC = () => {
  const { room } = useParams<{ room?: string }>();
  const location = useLocation();
  const navigate = useNavigate();
  const query = new URLSearchParams(location.search);
  const role = query.get("role");
  const clearYjsContent = useQuillState(state => state.clearYjsContent);

  // NDK refs
  const ndkRef = useRef<NDK | null>(null);
  const subRef = useRef<any>(null);

  // Media / UI refs
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const videoRefs = useRef<{ [id: string]: HTMLVideoElement | null }>({});
  const localStreamRef = useRef<MediaStream | null>(null);

  // WebRTC state
  const pcMapRef = useRef<PeerConnectionMap>({});
  const pendingCandidatesRef = useRef<{ [peerId: string]: RTCIceCandidateInit[] }>({});
  const streamsRef = useRef<StreamMap>({});

  // React state
  const [localId, setLocalId] = useState<string>("");
  const [remotePeerIds, setRemotePeerIds] = useState<string[]>([]);
  // unsubscribeRef preserved for planned NDK subscription cleanup — see VideoConference2 cleanup TODO
  // const unsubscribeRef = useRef<(() => void) | null>(null);

  // Track if redirect happened to avoid running handleEndCall unnecessarily
  const redirectedRef = useRef(false);

  /** Calls API to verify admin role; returns true if role is admin. */
  const verifyAdmin = async (): Promise<boolean> => {
    try {
      const response = await api.get(`/api/verify`);
      console.log("Admin verification successful:", response.data);
      return response.data.role === "admin";
    } catch (error) {
      console.error("Admin verification failed:", error);
      return false;
    }
  };

  /** Publishes a signaling message as a Nostr event (kind 30000) with room tag. */
  const publishSignal = async (ndk: NDK, payload: any) => {
    try {
      const ev = new NDKEvent(ndk);
      ev.kind = SIGNAL_KIND;
      ev.tags = [["room", String(room || "")]];
      ev.content = JSON.stringify(payload);
      await ev.publish();
      // console.log("📤 Nostr →", payload);
    } catch (e) {
      console.error("Failed to publish signal:", e);
    }
  };

  /** Creates an RTCPeerConnection for peerId, adds local tracks, wires ICE/ontrack/connectionstate; returns the PC. */
  const createPeerConnection = (peerId: string, ndk: NDK) => {
    const pc = new RTCPeerConnection(ICE_CONFIG);

    // Add local tracks
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach(track => pc.addTrack(track, localStreamRef.current as MediaStream));
    }

    pc.onicecandidate = (ev) => {
      if (ev.candidate) {
        // send ICE to the peer
        publishSignal(ndk, {
          type: "ice-candidate",
          from: localId,
          to: peerId,
          payload: ev.candidate
        }).catch(console.warn);
      }
    };

    pc.ontrack = (ev) => {
      const remoteStream = (ev.streams && ev.streams[0]) ? ev.streams[0] : new MediaStream();
      streamsRef.current[peerId] = remoteStream;

      // attach if element mounted
      const el = videoRefs.current[peerId];
      if (el) {
        el.srcObject = remoteStream;
        el.play().catch(() => {});
      }

      setRemotePeerIds(ids => {
        if (ids.includes(peerId)) return ids;
        return [...ids, peerId];
      });
    };

    pc.onconnectionstatechange = () => {
      const state = pc.connectionState;
      console.log(`pc(${peerId}) state:`, state);
      if (state === "failed" || state === "closed" || state === "disconnected") {
        try { pc.close(); } catch(e) {}
        delete pcMapRef.current[peerId];
        delete streamsRef.current[peerId];
        setRemotePeerIds(ids => ids.filter(i => i !== peerId));
      }
    };

    return pc;
  };

  /** Creates PC for peerId if not present, creates offer, sets local description, publishes offer via Nostr. */
  const createAndSendOffer = async (peerId: string, ndk: NDK) => {
    if (pcMapRef.current[peerId]) return; // already exists
    const pc = createPeerConnection(peerId, ndk);
    pcMapRef.current[peerId] = pc;

    try {
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);

      await publishSignal(ndk, {
        type: "offer",
        from: localId,
        to: peerId,
        payload: { sdp: pc.localDescription }
      });
    } catch (err) {
      console.error("createAndSendOffer err:", err);
    }
  };

  /** Handles incoming offer: creates PC, setRemoteDescription, createAnswer, flush pending ICE, publish answer. */
  const handleOffer = async (from: string, sdp: RTCSessionDescriptionInit, ndk: NDK) => {
    if (pcMapRef.current[from]) {
      console.warn("Already have pc for", from);
      return;
    }

    const pc = createPeerConnection(from, ndk);
    pcMapRef.current[from] = pc;

    try {
      await pc.setRemoteDescription(new RTCSessionDescription(sdp));
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);

      // flush any pending ICE candidates
      if (pendingCandidatesRef.current[from]) {
        for (const cand of pendingCandidatesRef.current[from]) {
          try { await pc.addIceCandidate(cand); } catch (e) { console.warn("addIce pending failed", e); }
        }
        delete pendingCandidatesRef.current[from];
      }

      await publishSignal(ndk, {
        type: "answer",
        from: localId,
        to: from,
        payload: { sdp: pc.localDescription }
      });
    } catch (err) {
      console.error("handleOffer err:", err);
    }
  };

  /** Handles incoming answer: setRemoteDescription on existing PC and flushes pending ICE candidates. */
  const handleAnswer = async (from: string, sdp: RTCSessionDescriptionInit) => {
    const pc = pcMapRef.current[from];
    if (!pc) {
      console.warn("No pc for answer from", from);
      return;
    }
    try {
      await pc.setRemoteDescription(new RTCSessionDescription(sdp));
      // flush pending candidates
      if (pendingCandidatesRef.current[from]) {
        for (const cand of pendingCandidatesRef.current[from]) {
          try { await pc.addIceCandidate(cand); } catch (e) { console.warn("addIce pending failed", e); }
        }
        delete pendingCandidatesRef.current[from];
      }
    } catch (err) {
      console.error("handleAnswer err:", err);
    }
  };

  /** Adds ICE candidate to PC for from; if PC not ready yet, stores candidate in pendingCandidatesRef. */
  const handleRemoteIce = async (from: string, candidate: RTCIceCandidateInit) => {
    const pc = pcMapRef.current[from];
    if (!pc) {
      // store for later
      pendingCandidatesRef.current[from] = pendingCandidatesRef.current[from] || [];
      pendingCandidatesRef.current[from].push(candidate);
      return;
    }
    try {
      await pc.addIceCandidate(candidate);
    } catch (err) {
      console.warn("addIceCandidate failed", err);
    }
  };

  /** Handles Nostr signaling events: join (create offer), offer (handleOffer), answer (handleAnswer), ice-candidate (handleRemoteIce). */
  const handleNDKEvent = async (ndk: NDK, ev: any) => {
    if (!ev || !ev.content) return;
    try {
      const msg = JSON.parse(ev.content);
      const { type, from, to: _to, payload } = msg;

      // ignore messages not for this room (NDK subscribe filter should handle room tag)
      // ignore messages from self
      if (!from || from === (ndk.signer as NDKPrivateKeySigner)?.pubkey || from === localId) return;

      // if 'join' announce is received => create offer to them
      if (type === "join") {
        const peerId = msg.peerId;
        if (!peerId) return;
        // don't call self and don't call if already connected
        if (peerId === localId) return;
        if (pcMapRef.current[peerId]) return;
        // If we have a stream, call immediately; otherwise wait until stream available.
        if (localStreamRef.current) {
          await createAndSendOffer(peerId, ndk);
        } else {
          // wait up to a few seconds for stream (simple retry)
          let retries = 10;
          /** Retries createAndSendOffer when local stream becomes available (up to 10 times, 300ms apart). */
          const tryLater = async () => {
            if (localStreamRef.current) {
              await createAndSendOffer(peerId, ndk);
            } else if (retries-- > 0) {
              setTimeout(tryLater, 300);
            }
          };
          tryLater();
        }
        return;
      }

      // handle offer/answer/ice-candidate
      if (type === "offer" && payload?.sdp) {
        const sdp = payload.sdp as RTCSessionDescriptionInit;
        const peerId = msg.from;
        await handleOffer(peerId, sdp, ndk);
        return;
      }

      if (type === "answer" && payload?.sdp) {
        const sdp = payload.sdp as RTCSessionDescriptionInit;
        const peerId = msg.from;
        await handleAnswer(peerId, sdp);
        return;
      }

      if (type === "ice-candidate" && payload) {
        const cand = payload as RTCIceCandidateInit;
        const peerId = msg.from;
        await handleRemoteIce(peerId, cand);
        return;
      }
    } catch (err) {
      console.warn("Malformed NDK event content", err);
    }
  };

  /** On mount: verify admin if role=admin, connect NDK, subscribe to room signals, get local media, announce join; cleanup on unmount calls handleEndCall and unsubscribes. */
  useEffect(() => {
    let mounted = true;
    redirectedRef.current = false;

    /** Initializes NDK, subscription, local stream, and join announcement. */
    const init = async () => {
      console.log("VideoChat: init start");
      if (role === "admin") {
        const ok = await verifyAdmin();
        console.log("verifyAdmin result:", ok);
        if (!ok) {
          redirectedRef.current = true;
          showAlert("Invalid admin access. Redirecting...", "warning");
          navigate("/");
          return;
        }
      }

      // init NDK with hardcoded private key
      const ndk = new NDK({ explicitRelayUrls: RELAYS });
      try {
        const signer = new NDKPrivateKeySigner(HARD_CODED_PRIVATE_KEY);
        ndk.signer = signer;
      } catch (e) {
        console.warn("Failed to set hardcoded signer", e);
      }

      ndkRef.current = ndk;

      try {
        await ndk.connect();
        console.log("✅ NDK connected");
      } catch (e) {
        console.error("NDK connect failed", e);
      }

      // optionally set a local id (use signer pubkey if available)
      try {
        const pubkey = (ndk.signer as NDKPrivateKeySigner)?.pubkey ?? "";
        setLocalId(pubkey || `local-${Math.random().toString(36).slice(2, 8)}`);
      } catch (_) {
        setLocalId(`local-${Math.random().toString(36).slice(2, 8)}`);
      }

      // subscribe to room signals
      const filter: NDKFilter = {
        kinds: [SIGNAL_KIND],
        "#room": [String(room || "")],
      } as any;

      const sub = ndk.subscribe(filter);
      subRef.current = sub;

      sub.on("event", (e: any) => {
        handleNDKEvent(ndk, e);
      });

      sub.on("close", (err: any) => {
        console.warn("NDK subscription closed:", err);
      });

      // get local media
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
        if (!mounted) {
          stream.getTracks().forEach(t => t.stop());
          return;
        }
        localStreamRef.current = stream;
        if (localVideoRef.current) {
          localVideoRef.current.srcObject = stream;
          localVideoRef.current.muted = true;
          try { await localVideoRef.current.play(); } catch (_) {}
        }
      } catch (err) {
        console.error("getUserMedia failed", err);
      }

      // Announce ourselves to the room so others can call us.
      try {
        await publishSignal(ndk, {
          type: "join",
          from: (ndk.signer as NDKPrivateKeySigner)?.pubkey ?? localId,
          peerId: (ndk.signer as NDKPrivateKeySigner)?.pubkey ?? localId
        });
      } catch (e) {
        console.warn("announce failed", e);
      }
      console.log("VideoChat: init end");
    };

    init();

    return () => {
      console.log("VideoChat cleanup");
      mounted = false;
      // Only end call if NOT redirected
      if (!redirectedRef.current) {
        handleEndCall();
      }
      try { subRef.current && subRef.current.unsubscribe && subRef.current.unsubscribe(); } catch (e) {}
    };
// eslint-disable-next-line react-hooks/exhaustive-deps
  }, [room]);

  /** Stops local/remote media, closes all PeerConnections, clears refs, unsubscribes NDK, calls leaveRoom and navigates. */
  const handleEndCall = async () => {
    console.log("🔚 Ending call...");

    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach(t => t.stop());
      localStreamRef.current = null;
    }
    if (localVideoRef.current) {
      localVideoRef.current.pause();
      // @ts-ignore
      localVideoRef.current.srcObject = null;
    }

    // close and cleanup all peer connections
    Object.values(pcMapRef.current).forEach(pc => {
      try { pc.close(); } catch (e) {}
    });
    pcMapRef.current = {};
    pendingCandidatesRef.current = {};
    streamsRef.current = {};
    setRemotePeerIds([]);

    // clear remote video elements
    Object.keys(videoRefs.current).forEach(k => {
      const v = videoRefs.current[k];
      if (v) {
        v.pause();
        // @ts-ignore
        v.srcObject = null;
      }
    });
    videoRefs.current = {};

    // unsubscribe and disconnect NDK
    try { subRef.current && subRef.current.unsubscribe && subRef.current.unsubscribe(); } catch (e) {}
    ndkRef.current = null;
    subRef.current = null;

    setLocalId("");

    if (room) {
      leaveRoom(room, () => {
        clearYjsContent();
        if (role === "admin") navigate("/admin/dashboard");
        else navigate("/");
      });
    }
  };

  /** Returns a ref callback that assigns the element to videoRefs[peerId] and attaches streamsRef[peerId] if present. */
  const setRemoteVideoRef = (peerId: string) => (el: HTMLVideoElement | null) => {
    videoRefs.current[peerId] = el;
    const stream = streamsRef.current[peerId];
    if (el && stream) {
      el.srcObject = stream;
      el.play().catch(() => {});
    }
  };

  return (
    <Container>
      <Row>
        <Col className="d-flex flex-column align-items-center">
          <p>My ID / Pubkey: {localId || "initializing..."}</p>
          <video
            ref={localVideoRef}
            autoPlay
            playsInline
            style={{ width: "30%", border: "2px solid green" }}
          />
        </Col>
      </Row>

      <Row className="text-center mt-3">
        <Col>
          <button onClick={handleEndCall} className="btn btn-danger">Leave Call</button>
        </Col>
      </Row>

      <Row className="mt-4">
        {remotePeerIds.map(peerId => (
          <Col xs={12} sm={6} md={4} lg={3} className="mb-4" key={peerId}>
            <p>Peer: {peerId}</p>
            <video
              ref={setRemoteVideoRef(peerId)}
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
