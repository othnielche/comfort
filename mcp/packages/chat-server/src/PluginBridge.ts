import { WebSocket, WebSocketServer } from "ws";
import * as http from "http";
import pino from "pino";
import type { ChatMessageRequest, ChatStreamChunk, ChatStatusUpdate, PluginTaskResponse } from "@penpot/mcp-common";

interface PendingTask {
    resolve: (result: any) => void;
    reject: (error: Error) => void;
}

/**
 * Lightweight bridge that manages WebSocket connections from plugin UIs
 * and forwards their messages to higher-level chat/agent components.
 * Also handles task execution for the agentic loop.
 */
export class PluginBridge {
    private readonly logger = pino({ name: "chat-PluginBridge" });
    private readonly wsServer: WebSocketServer;
    private readonly connectedClients: Set<WebSocket> = new Set();
    private readonly pendingTasks: Map<string, PendingTask> = new Map();
    private readonly taskTimeouts: Map<string, NodeJS.Timeout> = new Map();

    constructor(
        private readonly port: number,
        private readonly handlers: {
            onChatMessage: (msg: ChatMessageRequest, socket: WebSocket) => void;
        }
    ) {
        this.wsServer = new WebSocketServer({ port });
        this.setupWebSocketHandlers();
    }

    private setupWebSocketHandlers(): void {
        this.wsServer.on("connection", (ws: WebSocket, request: http.IncomingMessage) => {
            this.logger.info({ url: request.url }, "WebSocket client connected");
            this.connectedClients.add(ws);

            ws.on("message", (data: Buffer) => {
                try {
                    const raw = data.toString();
                    if (raw === "keep-alive") {
                        ws.send("keep-alive");
                        return;
                    }

                    const parsed = JSON.parse(raw);

                    if (parsed.type === "chat") {
                        this.logger.info({ sessionId: parsed.sessionId, text: parsed.text }, "[DEBUG] Incoming chat message");
                        this.handlers.onChatMessage(parsed as ChatMessageRequest, ws);
                    } else if (parsed.id && (parsed.success !== undefined || parsed.error !== undefined)) {
                        // This looks like a task response
                        this.handleTaskResponse(parsed as PluginTaskResponse<any>);
                    } else {
                        this.logger.warn({ msg: parsed }, "Received unsupported message type on chat WS");
                    }
                } catch (error) {
                    this.logger.error({ error }, "Failure while processing WebSocket message");
                }
            });

            ws.on("close", () => {
                this.logger.info("WebSocket client disconnected");
                this.connectedClients.delete(ws);
            });

            ws.on("error", (error) => {
                this.logger.error({ error }, "WebSocket connection error");
                this.connectedClients.delete(ws);
            });
        });

        this.logger.info({ port: this.port }, "Chat WebSocket server started");
    }

    /**
     * Sends a streaming chat chunk to the given socket.
     */
    public sendStreamChunk(socket: WebSocket, chunk: ChatStreamChunk): void {
        if (socket.readyState === WebSocket.OPEN) {
            if (chunk.done) {
                this.logger.info({ sessionId: chunk.sessionId }, "[DEBUG] Sent stream done chunk");
            }
            socket.send(JSON.stringify(chunk));
        }
    }

    /**
     * Sends a status update (e.g. \"Running tools...\") to the given socket.
     */
    public sendStatus(socket: WebSocket, status: ChatStatusUpdate): void {
        if (socket.readyState === WebSocket.OPEN) {
            if (status.text) {
                this.logger.info({ sessionId: status.sessionId, text: status.text }, "[DEBUG] Sent status update");
            }
            socket.send(JSON.stringify(status));
        }
    }

    /**
     * Executes a plugin task by sending it to the first available connected client.
     */
    public async executePluginTask(taskRequest: any): Promise<any> {
        if (this.connectedClients.size === 0) {
            throw new Error("No plugin instances are currently connected");
        }

        // Get the first available client
        const client = this.connectedClients.values().next().value as WebSocket;
        if (client.readyState !== WebSocket.OPEN) {
            throw new Error("Plugin instance is disconnected");
        }

        // Create a promise that will be resolved when we get the response
        return new Promise((resolve, reject) => {
            const timeoutMs = 30000; // 30 seconds timeout

            // Store the pending task
            this.pendingTasks.set(taskRequest.id, { resolve, reject });

            // Set up timeout
            const timeoutHandle = setTimeout(() => {
                this.pendingTasks.delete(taskRequest.id);
                this.taskTimeouts.delete(taskRequest.id);
                reject(new Error(`Task ${taskRequest.id} timed out after 30 seconds`));
            }, timeoutMs);

            this.taskTimeouts.set(taskRequest.id, timeoutHandle);

            // Send the task to the plugin
            client.send(JSON.stringify(taskRequest));
            this.logger.info(
                { taskId: taskRequest.id, task: taskRequest.task, codeLength: taskRequest.params?.code?.length },
                "[DEBUG] Sent task to plugin"
            );
        });
    }

    /**
     * Handles task responses from the plugin.
     */
    private handleTaskResponse(response: PluginTaskResponse<any>): void {
        const pendingTask = this.pendingTasks.get(response.id);
        if (!pendingTask) {
            this.logger.warn(`Received response for unknown task ID: ${response.id}`);
            return;
        }

        // Clear timeout and remove from pending
        const timeoutHandle = this.taskTimeouts.get(response.id);
        if (timeoutHandle) {
            clearTimeout(timeoutHandle);
            this.taskTimeouts.delete(response.id);
        }
        this.pendingTasks.delete(response.id);

        // Resolve or reject based on the response
        if (response.success) {
            pendingTask.resolve({
                success: true,
                data: response.data
            });
        } else {
            pendingTask.resolve({
                success: false,
                error: response.error || "Task execution failed"
            });
        }

        this.logger.info(
            { taskId: response.id, success: response.success, hasData: response.data !== undefined },
            "[DEBUG] Task response received from plugin"
        );
    }
}

