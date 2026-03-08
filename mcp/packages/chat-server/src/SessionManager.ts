import { WebSocket } from "ws";

export type ChatRole = "system" | "user" | "assistant" | "tool";

export interface ChatMessage {
    role: ChatRole;
    content: string;
    name?: string;
    tool_call_id?: string;
}

export interface ChatSession {
    id: string;
    /**
     * Ordered chat history for this session (excluding transient UI state).
     */
    history: ChatMessage[];
    /**
     * Latest WebSocket connection associated with this session.
     */
    socket: WebSocket;
    /**
     * Last activity timestamp (ms since epoch).
     */
    lastActive: number;
}

/**
 * In‑memory session store with simple idle pruning.
 */
export class SessionManager {
    private readonly sessions = new Map<string, ChatSession>();
    private readonly idleMillis: number;

    constructor(idleMillis: number = 2 * 60 * 60 * 1000) {
        this.idleMillis = idleMillis;
        const sweepInterval = Math.max(60_000, Math.floor(this.idleMillis / 4));
        setInterval(() => this.pruneIdleSessions(), sweepInterval).unref();
    }

    getOrCreateSession(id: string, socket: WebSocket): ChatSession {
        const now = Date.now();
        const existing = this.sessions.get(id);
        if (existing) {
            existing.socket = socket;
            existing.lastActive = now;
            return existing;
        }

        const session: ChatSession = {
            id,
            history: [],
            socket,
            lastActive: now,
        };
        this.sessions.set(id, session);
        return session;
    }

    getSession(id: string): ChatSession | undefined {
        return this.sessions.get(id);
    }

    appendMessage(id: string, message: ChatMessage): void {
        const session = this.sessions.get(id);
        if (!session) {
            return;
        }
        session.history.push(message);
        session.lastActive = Date.now();
    }

    getHistory(id: string): ChatMessage[] {
        const session = this.sessions.get(id);
        return session ? session.history : [];
    }

    private pruneIdleSessions(): void {
        const now = Date.now();
        for (const [id, session] of this.sessions.entries()) {
            if (now - session.lastActive > this.idleMillis) {
                this.sessions.delete(id);
            }
        }
    }
}

