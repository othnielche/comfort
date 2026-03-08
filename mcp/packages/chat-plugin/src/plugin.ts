import { ExecuteCodeTaskHandler } from "./task-handlers/ExecuteCodeTaskHandler";
import { GetDocumentContextTaskHandler } from "./task-handlers/GetDocumentContextTaskHandler";
import { Task, TaskHandler } from "./TaskHandler";

declare const CHAT_SERVER_WEBSOCKET_URL: string;

/**
 * Registry of all available task handlers.
 */
const taskHandlers: TaskHandler[] = [
  new ExecuteCodeTaskHandler(),
  new GetDocumentContextTaskHandler(),
];

// Open the plugin UI (React chat panel)
penpot.ui.open("Penpot AI Chat", `?theme=${penpot.theme}`, {
  width: 320,
  height: 420,
  hidden: false
} as any);

// When the iframe UI signals it is ready, send it the WS URL
type UIMessage =
  | { type: "ui-initialized" }
  | { id: string; task?: string; params?: any }
  | { type: "update-connection-status"; status: string };

penpot.ui.onMessage<UIMessage>((message) => {
  if (typeof message === "object" && "type" in message && message.type === "ui-initialized") {
    penpot.ui.sendMessage({
      type: "start-server",
      url: CHAT_SERVER_WEBSOCKET_URL
    });
  } else if (
    typeof message === "object" &&
    "id" in message &&
    "task" in message &&
    message.task != null &&
    message.id
  ) {
    handlePluginTaskRequest({
      id: message.id,
      task: message.task,
      params: message.params ?? {}
    }).catch((error) => {
      console.error("Error in handlePluginTaskRequest:", error);
    });
  }
});

// Normalize task names: accept both snake_case (from LLM tools) and camelCase (plugin convention)
const TASK_ALIASES: Record<string, string> = {
  execute_code: "executeCode",
  get_context: "getDocumentContext",
};

async function handlePluginTaskRequest(request: { id: string; task: string; params: any }): Promise<void> {
  const normalizedTask = TASK_ALIASES[request.task] ?? request.task;
  const task = new Task(request.id, normalizedTask, request.params);

  const handler = taskHandlers.find((h) => h.isApplicableTo(task));

  if (handler) {
    try {
      await handler.handle(task);
      if (!task.isResponseSent) {
        task.sendSuccess("Task completed without a specific response.");
      }
    } catch (error) {
      console.error("Error handling task:", error);
      const errorMessage = error instanceof Error ? error.message : "Unknown error";
      task.sendError(`Error handling task: ${errorMessage}`);
    }
  } else {
    console.error("Unknown plugin task:", request.task);
    task.sendError(`Unknown task type: ${request.task}`);
  }
}

// Forward theme changes into the iframe so it can match the editor theme
penpot.on("themechange", (theme) => {
  penpot.ui.sendMessage({
    source: "penpot",
    type: "themechange",
    theme
  });
});

