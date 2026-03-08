import React, { useEffect, useRef, useState } from "react";
import type { ChatStreamChunk, ChatStatusUpdate } from "@penpot/mcp-common";

type MessageRole = "user" | "assistant";

interface Message {
  id: string;
  role: MessageRole;
  text: string;
}

interface ChatUIProps {
  sendChat: (text: string) => void;
}

export const ChatUI: React.FC<ChatUIProps> = ({ sendChat }) => {
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const assistantBufferRef = useRef<string>("");
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const handler = (event: MessageEvent) => {
      const data = event.data as ChatStreamChunk | ChatStatusUpdate | any;

      if (data.type === "chat-stream") {
        setStreaming(true);
        assistantBufferRef.current += data.delta;
        if (data.done) {
          const text = assistantBufferRef.current;
          assistantBufferRef.current = "";
          setStreaming(false);
          if (text) {
            setMessages((prev) => [...prev, { id: `${Date.now()}-assistant`, role: "assistant", text }]);
          }
        }
      } else if (data.type === "chat-status") {
        setStatus(data.text || null);
      } else if (data.type === "update-connection-status") {
        if (data.status === "connected") {
          setStatus(null);
        } else if (data.status === "disconnected" || data.status === "error") {
          setStatus("Disconnected – ensure chat server is running on port 4501");
        }
      }
    };

    window.addEventListener("message", handler);
    return () => window.removeEventListener("message", handler);
  }, []);

  useEffect(() => {
    if (listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
  }, [messages, streaming]);

  const handleSend = () => {
    const text = input.trim();
    if (!text) return;
    setMessages((prev) => [...prev, { id: `${Date.now()}-user`, role: "user", text }]);
    setInput("");
    sendChat(text);
  };

  const handleKeyDown: React.KeyboardEventHandler<HTMLInputElement> = (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  return (
    <div className="chat-container">
      {/* Header */}
      <div className="chat-header">
        <div className="chat-title">
          <div className="chat-icon">🤖</div>
          <span>Penpot AI</span>
        </div>
        <div className="chat-subtitle">Design assistant</div>
      </div>

      {/* Messages */}
      <div className="chat-messages" ref={listRef}>
        {messages.length === 0 && (
          <div className="chat-welcome">
            <div className="welcome-icon">✨</div>
            <div className="welcome-text">
              <div className="welcome-title">Hi! I'm your Penpot AI assistant</div>
              <div className="welcome-subtitle">
                I can help you create shapes, modify designs, and more. Try saying:
              </div>
              <div className="welcome-examples">
                <div className="example">"Create a green square"</div>
                <div className="example">"Add a red circle"</div>
                <div className="example">"Make it bigger"</div>
              </div>
            </div>
          </div>
        )}
        
        {messages.map((m) => (
          <div key={m.id} className={`message ${m.role}`}>
            <div className="message-avatar">
              {m.role === "user" ? "👤" : "🤖"}
            </div>
            <div className="message-content">
              <div className="message-text">{m.text}</div>
            </div>
          </div>
        ))}
        
        {streaming && (
          <div className="message assistant">
            <div className="message-avatar">🤖</div>
            <div className="message-content">
              <div className="message-text">
                {assistantBufferRef.current}
                <span className="typing-indicator">▋</span>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Status */}
      {status && (
        <div className="chat-status">
          <div className="status-indicator"></div>
          <span>{status}</span>
        </div>
      )}

      {/* Input */}
      <div className="chat-input-container">
        <div className="chat-input-wrapper">
          <input
            className="chat-input"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Ask me to create or modify your design..."
            disabled={streaming}
          />
          <button
            className={`chat-send-button ${input.trim() ? 'active' : ''}`}
            type="button"
            onClick={handleSend}
            disabled={!input.trim() || streaming}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
              <path
                d="M2 21L23 12L2 3V10L17 12L2 14V21Z"
                fill="currentColor"
              />
            </svg>
          </button>
        </div>
      </div>
    </div>
  );
};

