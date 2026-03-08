import React from "react";
import ReactDOM from "react-dom/client";
import "./style.css";
import { ChatUI } from "./ChatUI";
import type { ChatMessageRequest } from "@penpot/mcp-common";

declare const CHAT_SERVER_WEBSOCKET_URL: string;

const KEEP_ALIVE_TIME = 30000;

let ws: WebSocket | null = null;
let sessionId = crypto.randomUUID();

function sendChat(text: string) {
  if (!ws || ws.readyState !== WebSocket.OPEN) {
    console.error("WebSocket not connected; cannot send chat");
    return;
  }
  const msg: ChatMessageRequest = {
    type: "chat",
    sessionId,
    text
  };
  ws.send(JSON.stringify(msg));
}

function connect() {
  if (ws && ws.readyState === WebSocket.OPEN) {
    return;
  }

  ws = new WebSocket(CHAT_SERVER_WEBSOCKET_URL);

  ws.onopen = () => {
    window.postMessage({ type: "update-connection-status", status: "connected" }, "*");
    setInterval(() => {
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send("keep-alive");
      }
    }, KEEP_ALIVE_TIME);
  };

  ws.onclose = () => {
    window.postMessage({ type: "update-connection-status", status: "disconnected" }, "*");
  };

  ws.onerror = () => {
    window.postMessage({ type: "update-connection-status", status: "error" }, "*");
  };

  ws.onmessage = (event) => {
    try {
      if (event.data === "keep-alive") {
        return;
      }
      const payload = JSON.parse(event.data);
      // Chat stream and status: forward to ChatUI (same window)
      if (payload.type === "chat-stream" || payload.type === "chat-status") {
        window.postMessage(payload, "*");
      } else if (payload.id && payload.task) {
        // Task request from server: forward to plugin sandbox
        parent.postMessage(payload, "*");
      }
    } catch (error) {
      console.error("Failed to parse WS message", error);
    }
  };
}

// Connect to chat server as soon as UI loads (don't wait for start-server)
connect();

window.addEventListener("message", (event) => {
  if (event.data.type === "start-server") {
    connect();
  } else if (event.data.source === "penpot") {
    document.body.dataset.theme = event.data.theme;
  } else if (event.data.type === "task-response" && event.data.response && ws?.readyState === WebSocket.OPEN) {
    // Task response from plugin: forward to chat server
    ws.send(JSON.stringify(event.data.response));
  }
});

// notify plugin.ts that UI is ready
parent.postMessage({ type: "ui-initialized" }, "*");

const root = ReactDOM.createRoot(document.getElementById("root") as HTMLElement);
root.render(<ChatUI sendChat={sendChat} />);

