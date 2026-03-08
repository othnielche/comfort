import express from "express";
import http from "http";
import pino from "pino";
import { PluginBridge } from "./PluginBridge";
import { SessionManager } from "./SessionManager";
import { OpenRouterClient } from "./OpenRouterClient";
import { AgentLoop } from "./AgentLoop";
import type { ChatMessageRequest } from "@penpot/mcp-common";

const logLevel = process.env.LOG_LEVEL ?? "info";
const logger = pino({ name: "mcp-chat-server", level: logLevel });

const CHAT_SERVER_PORT = Number(process.env.CHAT_SERVER_PORT ?? 4500);
const CHAT_WS_PORT = Number(process.env.CHAT_WS_PORT ?? 4501);

function startHttpServer(): http.Server {
    const app = express();

    app.get("/health", (_req, res) => {
        res.json({ status: "ok" });
    });

    const server = app.listen(CHAT_SERVER_PORT, () => {
        logger.info(`HTTP server listening on port ${CHAT_SERVER_PORT}`);
    });

    return server;
}

async function main() {
    startHttpServer();

    const sessions = new SessionManager();
    const llm = new OpenRouterClient();
    let agent: AgentLoop;

    const bridge = new PluginBridge(CHAT_WS_PORT, {
        onChatMessage: async (msg: ChatMessageRequest, socket) => {
            try {
                await agent.handleUserMessage(msg, socket);
            } catch (error) {
                logger.error({ error }, "Error handling chat message");
                const errorText = error instanceof Error ? error.message : "An error occurred";
                bridge.sendStreamChunk(socket, {
                    type: "chat-stream",
                    sessionId: msg.sessionId,
                    delta: `Sorry, something went wrong: ${errorText}`,
                    done: true,
                });
                bridge.sendStatus(socket, { type: "chat-status", sessionId: msg.sessionId, text: "" });
            }
        },
    });

    agent = new AgentLoop(sessions, llm, bridge);
}

void main();

