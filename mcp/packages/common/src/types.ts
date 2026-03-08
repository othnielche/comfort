/**
 * Result of a plugin task execution.
 *
 * Contains the outcome status of a task and any additional result data.
 */
export interface PluginTaskResult<T> {
    /**
     * Optional result data from the task execution.
     */
    data?: T;
}

/**
 * Request message sent from server to plugin.
 *
 * Contains a unique identifier, task name, and parameters for execution.
 */
export interface PluginTaskRequest {
    /**
     * Unique identifier for request/response correlation.
     */
    id: string;

    /**
     * The name of the task to execute.
     */
    task: string;

    /**
     * The parameters for task execution.
     */
    params: any;
}

/**
 * Response message sent from plugin back to server.
 *
 * Contains the original request ID and the execution result.
 */
export interface PluginTaskResponse<T> {
    /**
     * Unique identifier matching the original request.
     */
    id: string;

    /**
     * Whether the task completed successfully.
     */
    success: boolean;

    /**
     * Optional error message if the task failed.
     */
    error?: string;

    /**
     * The result of the task execution.
     */
    data?: T;
}

/**
 * Parameters for the executeCode task.
 */
export interface ExecuteCodeTaskParams {
    /**
     * The JavaScript code to be executed.
     */
    code: string;
}

/**
 * Result data for the executeCode task.
 */
export interface ExecuteCodeTaskResultData<T> {
    /**
     * The result of the executed code, if any.
     */
    result: T;

    /**
     * Captured console output during code execution.
     */
    log: string;
}

/**
 * Chat message sent from a plugin UI to the server.
 *
 * Used to initiate or continue an LLM-driven assistant conversation.
 */
export interface ChatMessageRequest {
    /**
     * Discriminator for chat messages in the WebSocket protocol.
     */
    type: "chat";

    /**
     * Identifier for the logical chat session.
     */
    sessionId: string;

    /**
     * Raw user prompt text.
     */
    text: string;
}

/**
 * Streaming chunk of assistant text sent from server to plugin UI.
 *
 * Enables token-by-token rendering in the chat panel.
 */
export interface ChatStreamChunk {
    /**
     * Discriminator for streaming chat chunks.
     */
    type: "chat-stream";

    /**
     * Identifier of the chat session this chunk belongs to.
     */
    sessionId: string;

    /**
     * Partial text delta from the LLM.
     */
    delta: string;

    /**
     * Indicates whether this is the final chunk for the current message.
     */
    done: boolean;
}

/**
 * Status update for long‑running operations (e.g. tool calls) sent
 * from server to plugin UI.
 */
export interface ChatStatusUpdate {
    /**
     * Discriminator for status updates.
     */
    type: "chat-status";

    /**
     * Identifier of the chat session this status refers to.
     */
    sessionId: string;

    /**
     * Human‑readable status text to display in the UI.
     */
    text: string;
}
