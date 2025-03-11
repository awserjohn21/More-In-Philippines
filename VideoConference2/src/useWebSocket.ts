import { useEffect, useRef } from "react";

export const useWebSocket = (url: string, onMessage: (data: any) => void) => {
    const socketRef = useRef<WebSocket | null>(null);

    useEffect(() => {
        if (socketRef.current) return; // Prevent multiple WebSocket instances

        socketRef.current = new WebSocket("ws://localhost:8080/ws");

        socketRef.current.onopen = () => {
            console.log("✅ WebSocket Connected");
        };

        socketRef.current.onmessage = (event) => {
            const data = JSON.parse(event.data);
            onMessage(data);
        };

        socketRef.current.onclose = () => console.log("❌ WebSocket Disconnected");
        socketRef.current.onerror = (error) => console.error("⚠️ WebSocket Error:", error);

        return () => {
            socketRef.current?.close();
        };
    }, [url, onMessage]); // `url` and `onMessage` are stable dependencies

    const sendMessage = (message: any) => {
        if (socketRef.current?.readyState === WebSocket.OPEN) {
            socketRef.current.send(JSON.stringify(message));
        } else {
            console.warn("🚨 WebSocket is not open yet!");
        }
    };

    return { sendMessage };
};
