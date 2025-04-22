// App.tsx
import { useEffect, useRef, useState } from "react";
import SimplePeer from "simple-peer";

const ws = new WebSocket("ws://localhost:8080/ws");

type PeerMap = {
  [id: string]: SimplePeer.Instance;
};

function App() {
  const [myID, setMyID] = useState<string>("");
  const peers = useRef<PeerMap>({});
  const videoRefs = useRef<{ [id: string]: HTMLVideoElement }>({});

  useEffect(() => {
    navigator.mediaDevices.getUserMedia({ video: true, audio: true }).then(stream => {
      ws.onmessage = e => {
        const data = JSON.parse(e.data);
        if (data.type === "join") {
          const peer = new SimplePeer({ initiator: true, trickle: false, stream });
          setupPeer(peer, data.id, stream);
        } else if (data.type === "signal") {
          let peer = peers.current[data.from];
          if (!peer) {
            peer = new SimplePeer({ initiator: false, trickle: false, stream });
            setupPeer(peer, data.from, stream);
          }
          peer.signal(data.signal);
        } else if (data.type === "leave") {
          if (peers.current[data.id]) {
            peers.current[data.id].destroy();
            delete peers.current[data.id];
          }
        }
      };
    });
  }, []);

  function setupPeer(peer: SimplePeer.Instance, id: string, stream: MediaStream) {
    peers.current[id] = peer;

    peer.on("signal", signal => {
      ws.send(JSON.stringify({ type: "signal", signal, to: id }));
    });

    peer.on("stream", remoteStream => {
      const video = document.getElementById("video-" + id) as HTMLVideoElement;
      if (video) {
        video.srcObject = remoteStream;
        video.play();
      }
    });

    peer.on("close", () => {
      delete peers.current[id];
    });
  }

  return (
    <div>
      <h1>WebRTC Mesh (5 Users)</h1>
      <video id="video-self" autoPlay muted />
      {[...Array(5)].map((_, i) => (
        <video key={i} id={`video-${i}`} autoPlay />
      ))}
    </div>
  );
}

export default App;
