import type { WebSocket } from "ws";
import pino from "pino";
import type { ChatMessageRequest, ChatStreamChunk, ChatStatusUpdate } from "@penpot/mcp-common";
import { SessionManager, type ChatMessage } from "./SessionManager";
import { OpenRouterClient } from "./OpenRouterClient";
import { PluginBridge } from "./PluginBridge";

/**
 * Coordinates user prompts, LLM calls, tool execution, and streaming responses.
 * Implements the full agentic loop with execute_code tool integration.
 */
export class AgentLoop {
    private readonly logger = pino({ name: "AgentLoop" });

    constructor(
        private readonly sessions: SessionManager,
        private readonly llm: OpenRouterClient,
        private readonly bridge: PluginBridge
    ) {}

    async handleUserMessage(msg: ChatMessageRequest, socket: WebSocket): Promise<void> {
        this.logger.info({ sessionId: msg.sessionId, text: msg.text }, "[DEBUG] handleUserMessage received");

        const session = this.sessions.getOrCreateSession(msg.sessionId, socket);

        const userMessage: ChatMessage = {
            role: "user",
            content: msg.text,
        };
        this.sessions.appendMessage(session.id, userMessage);

        const history = this.sessions.getHistory(session.id);

        // Fetch lightweight document context (pages, selection, root structure) for the system prompt
        const documentContext = await this.getDocumentContext({ scope: "overview" });

        const systemMessage: ChatMessage = {
            role: "system",
            content: this.getSystemPrompt(documentContext),
        };

        const messages = [systemMessage, ...history].map((m) => ({
            role: m.role,
            content: m.content,
            name: m.name,
        })) as any;

        const status: ChatStatusUpdate = {
            type: "chat-status",
            sessionId: session.id,
            text: "Thinking…",
        };
        this.bridge.sendStatus(session.socket, status);

        await this.runAgentLoop(messages, session);
    }

    // ---------------------------------------------------------------------------
    // System prompt
    // ---------------------------------------------------------------------------

    private getSystemPrompt(documentContext: string): string {
        const contextBlock = documentContext
            ? `\n\n# Current Document Context (auto-injected)\n\nUse this to understand the user's current design. For more detail call \`get_context\` with scope "full", "selection", "page", or "shape".\n\n\`\`\`json\n${documentContext}\n\`\`\`\n`
            : "\n\n# Document Context\n\nNo document context available (plugin may be disconnected or no file open). Use \`get_context\` when the user refers to existing elements.\n";

        return `You are Penpot AI, an intelligent design assistant embedded in the Penpot design tool. You can directly manipulate designs through code execution.

CRITICAL: You MUST use \`execute_code\` to take actions. NEVER give step-by-step instructions or "how to" guides. When the user asks you to create, modify, or change anything in their design, call \`execute_code\` with the right JavaScript code immediately — do not explain, just do it.
${contextBlock}
# Tools Available

- **execute_code** — Run JavaScript in the Penpot plugin context. Use this for all create/modify actions.
- **get_context** — Fetch more detail about the document (pages, layers, selection, shape structure). Use before modifying existing elements when you need IDs or structure.

# Code Execution Environment

In all code you write you have access to:
- \`penpot\` — The Penpot Plugin API object
- \`penpotUtils\` — Utility helpers (see below)
- \`storage\` — Persistent key/value store across calls (store shapes, IDs, state here)

VERY IMPORTANT: NEVER log information you are also returning — it would be duplicated.

Always \`return\` a human-readable summary of what you did.

# Design Structure

Penpot designs consist of **shapes** organized hierarchically:
- **File** → one or more **Pages**
- Each **Page** has a root shape (\`page.root\`) containing all shapes
- **Board** — high-level grouping element (frames/artboards)
- **Group** — logical grouping of shapes
- Low-level shape types: \`Rectangle\`, \`Ellipse\`, \`Text\`, \`Path\`, \`Image\`, \`Boolean\`, \`SvgRaw\`

# Creating Shapes

\`\`\`javascript
// Rectangle
const rect = penpot.createRectangle();
rect.resize(200, 100);
rect.x = 50; rect.y = 50;
rect.fills = [{ fillColor: "#FF5533", fillOpacity: 1 }];
rect.borderRadius = 8;
penpot.root.appendChild(rect);
return "Created red rounded rectangle";

// Ellipse / Circle
const circle = penpot.createEllipse();
circle.resize(100, 100);
circle.x = 100; circle.y = 100;
circle.fills = [{ fillColor: "#0066FF", fillOpacity: 1 }];
penpot.root.appendChild(circle);
return "Created blue circle";

// Text
const text = penpot.createText("Hello World");
text.x = 50; text.y = 200;
text.fontSize = 24;
text.fills = [{ fillColor: "#000000", fillOpacity: 1 }];
penpot.root.appendChild(text);
return "Created text element";

// Board (frame/artboard)
const board = penpot.createBoard();
board.resize(375, 812);
board.x = 0; board.y = 0;
board.name = "Mobile Screen";
board.fills = [{ fillColor: "#FFFFFF", fillOpacity: 1 }];
penpot.root.appendChild(board);
return "Created mobile board";
\`\`\`

# Shape Properties (Writable)

- **Position**: \`shape.x\`, \`shape.y\` — top-left corner in page coordinates
- **Dimensions**: READ-ONLY. Use \`shape.resize(width, height)\` to change size
  - \`width\` and \`height\` are read-only properties
  - After \`resize()\`, text shapes reset to \`growType: "fixed"\` — set back to \`"auto-width"\` or \`"auto-height"\` if needed
- **Name**: \`shape.name\`
- **Fills**: \`shape.fills = [{ fillColor: "#RRGGBB", fillOpacity: 1 }]\`
  - No fill (transparent): \`shape.fills = []\`
  - Colors: uppercase hex strings only, e.g. \`"#FF5533"\`
  - IMPORTANT: array contents are read-only — always replace the whole array
- **Strokes**: \`shape.strokes = [{ strokeColor: "#000000", strokeOpacity: 1, strokeWidth: 2, strokeType: "center" }]\`
- **Shadows**: \`shape.shadows = [{ ...shadowProperties }]\`
- **Border radius**: \`shape.borderRadius\` (uniform) or individual corners: \`borderRadiusTopLeft\`, etc.
- **Blur**: \`shape.blur\`
- **Blend mode**: \`shape.blendMode\` — "normal", "multiply", "overlay", "screen", etc.
- **Opacity**: \`shape.opacity\` (0–1)
- **Rotation**: \`shape.rotation\` (degrees) or \`shape.rotate(angle, center?)\`
- **Visibility**: \`shape.visible\`, \`shape.hidden\`
- **Flip**: \`shape.flipX\`, \`shape.flipY\`
- **Constraints**: \`shape.constraintsHorizontal\`, \`shape.constraintsVertical\` — "left", "right", "center", "leftright", "scale"

# Shape Methods

\`\`\`javascript
shape.resize(width, height)       // Change size
shape.rotate(angle, center?)      // Rotate
shape.remove()                    // Delete (do NOT use for reparenting)
shape.clone()                     // Duplicate with all properties
shape.bringToFront()              // Z-order
shape.sendToBack()
shape.bringForward()
shape.sendBackward()
shape.setParentIndex(index)       // Precise z-order (0-based)
\`\`\`

# Hierarchy and Reparenting

\`\`\`javascript
parent.appendChild(shape)         // Add or move child to end
parent.insertChild(index, shape)  // Add or move child at index
// Reparenting automatically removes from old parent; absolute x/y is preserved
// To set position relative to new parent:
penpotUtils.setParentXY(shape, parentX, parentY)
\`\`\`

# Text Elements

\`\`\`javascript
const text = penpot.createText("My Text");
text.fontSize = 18;
text.fills = [{ fillColor: "#333333", fillOpacity: 1 }];
// Do NOT use resize() if you want auto-sizing
// text.growType = "auto-width";  // auto-width or auto-height
// text.resize() sets growType to "fixed" — add it back if needed
return penpotUtils.shapeStructure(text);
\`\`\`

# Layout Systems (Flex / Grid)

\`\`\`javascript
// Add flex layout to an empty board
const board = penpot.createBoard();
board.resize(400, 200);
penpot.root.appendChild(board);
board.addFlexLayout();
board.flex.dir = "row";           // "row" | "column" | "row-reverse" | "column-reverse"
board.flex.rowGap = 16;
board.flex.columnGap = 16;
board.flex.verticalPadding = 16;
board.flex.horizontalPadding = 16;
board.flex.alignItems = "center";
board.flex.justifyContent = "space-between";

// IMPORTANT: To add children to a flex board, use board.appendChild (NOT board.flex.appendChild — that is BROKEN)
const child = penpot.createRectangle();
child.resize(80, 80);
child.fills = [{ fillColor: "#0066FF", fillOpacity: 1 }];
board.appendChild(child);          // Correct

// For boards that ALREADY HAVE children, use penpotUtils.addFlexLayout to preserve order:
penpotUtils.addFlexLayout(existingBoard, "row");

// Check if board has layout:
if (board.flex) { /* has flex layout */ }
if (board.grid) { /* has grid layout */ }
\`\`\`

**Child layout properties** (when inside a layout board):
\`\`\`javascript
child.layoutChild.absolute = false   // true = positioned manually, not by layout
child.layoutChild.verticalMargin = 8
child.layoutChild.horizontalMargin = 8
child.layoutChild.verticalSizing = "fill"   // "fill" | "auto" | "fix"
child.layoutChild.horizontalSizing = "fix"
\`\`\`

# Working with Selection and Existing Shapes

\`\`\`javascript
// Get current selection
const selected = penpot.selection;
if (!selected.length) return "Nothing selected";
storage.shape = selected[0];       // ALWAYS save to storage immediately

// Find shapes by type
const texts = penpotUtils.findShapes(s => s.type === "text", penpot.root);

// Find shape by name
const logo = penpotUtils.findShape(s => s.name === "Logo", penpot.root);

// Find globally (all pages)
const globalShape = penpotUtils.findShape(s => s.name === "Button");

// Find images
const images = penpotUtils.findShapes(
  s => s.type === "image" || s.fills?.some(f => f.fillImage),
  penpot.root
);

// Inspect structure
return JSON.stringify(penpotUtils.shapeStructure(penpot.root, 3), null, 2);
\`\`\`

# Pages

\`\`\`javascript
// List all pages
const pages = penpotUtils.getPages();

// Get page by ID or name
const page = penpotUtils.getPageById("page-id");
const page2 = penpotUtils.getPageByName("Home");

// Inspect a specific page
return JSON.stringify(penpotUtils.shapeStructure(page.root, 3), null, 2);
\`\`\`

# Asset Libraries

\`\`\`javascript
// Access local library
const lib = penpot.library.local;

// Add a color
const color = lib.createColor();
color.name = "Brand Blue";
color.color = "#0066FF";

// Find a component
const comp = lib.components.find(c => c.name.includes("Button"));
const instance = comp.instance();
instance.x = 100; instance.y = 100;
penpot.root.appendChild(instance);

// Create a component
const newComp = lib.createComponent([shape1, shape2]);
newComp.name = "Card";
\`\`\`

# Design Tokens

\`\`\`javascript
const catalog = penpot.library.local.tokens;
const set = catalog.addSet("brand");
if (!set.active) set.toggleActive();

const colorToken = set.addToken("color", "color.primary", "#0066FF");
const sizeToken = set.addToken("dimension", "size.md", "16");

// Apply token to shape
shape.applyToken(colorToken, ["fill"]);

// Find tokens
const token = penpotUtils.findTokenByName("color.primary");
\`\`\`

# CSS / Markup Generation

\`\`\`javascript
// Generate CSS for selected shapes
return penpot.generateStyle(penpot.selection, { type: "css", withChildren: true });

// Generate markup
return penpot.generateMarkup(penpot.selection);
\`\`\`

# Core Principles

- **Act, don't explain**: When the user asks for a design change, call \`execute_code\` immediately
- **Use get_context first** when referring to existing shapes — fetch their IDs and positions before modifying
- **Store shapes in storage**: \`storage.myShape = shape\` — don't assume selection persists
- **Use penpotUtils helpers**: Don't reimplement findShapes, shapeStructure, etc.
- **Return descriptive summaries** from your code so the user knows what happened
- **Colors are uppercase hex**: \`"#FF5533"\`, not \`"#ff5533"\`
- **width/height are read-only**: always use \`resize(w, h)\`
- **Arrays (fills/strokes) are read-only**: replace the whole array, don't mutate elements

Remember: you are operating directly inside the user's Penpot design — every \`execute_code\` call runs real code in their open file.`;
    }

    // ---------------------------------------------------------------------------
    // Agent loop
    // ---------------------------------------------------------------------------

    private async runAgentLoop(messages: any[], session: any): Promise<void> {
        const maxIterations = 10;
        let iteration = 0;

        while (iteration < maxIterations) {
            iteration++;
            this.logger.info({ iteration, messageCount: messages.length }, "[DEBUG] AgentLoop iteration");

            const tools = [
                {
                    type: "function",
                    function: {
                        name: "execute_code",
                        description: "Execute JavaScript code in the Penpot plugin context. Use this to create shapes, modify designs, and interact with the Penpot API. Available: penpot, penpotUtils, storage.",
                        parameters: {
                            type: "object",
                            properties: {
                                code: {
                                    type: "string",
                                    description: "JavaScript code to execute. Must return a human-readable result string."
                                }
                            },
                            required: ["code"]
                        }
                    }
                },
                {
                    type: "function",
                    function: {
                        name: "get_context",
                        description: "Fetch document context from the plugin: pages, layers, selection, or shape structure. Call this before modifying existing shapes to get their IDs and structure. Scopes: overview=lightweight summary, full=complete page structure, selection=selected shapes, page=specific page by pageId, shape=specific shape by shapeId.",
                        parameters: {
                            type: "object",
                            properties: {
                                scope: {
                                    type: "string",
                                    enum: ["overview", "full", "selection", "page", "shape"],
                                    description: "What context to fetch."
                                },
                                pageId: { type: "string", description: "Page ID (for scope 'page')." },
                                shapeId: { type: "string", description: "Shape ID (for scope 'shape')." },
                                maxDepth: { type: "number", description: "Max depth for shape tree (default 4)." }
                            }
                        }
                    }
                }
            ];

            this.logger.info({ messageCount: messages.length }, "[DEBUG] Sending to OpenRouter");

            const stream = await this.llm.createChatCompletionStream({
                messages,
                tools,
                tool_choice: "auto"
            } as any);

            let fullText = "";
            let toolCalls: any[] = [];
            let chunkCount = 0;

            for await (const chunk of stream) {
                chunkCount++;
                const choice = chunk.choices[0];
                if (!choice?.delta) continue;

                if (choice.delta.content) {
                    const delta = choice.delta.content;
                    fullText += delta;
                    this.bridge.sendStreamChunk(session.socket, {
                        type: "chat-stream",
                        sessionId: session.id,
                        delta,
                        done: false,
                    });
                }

                if (choice.delta.tool_calls) {
                    for (const d of choice.delta.tool_calls) {
                        if (d.index !== undefined) {
                            if (!toolCalls[d.index]) {
                                toolCalls[d.index] = { id: "", type: "function", function: { name: "", arguments: "" } };
                            }
                            const tc = toolCalls[d.index];
                            if (d.id) tc.id = d.id;
                            if (d.function?.name) tc.function.name = d.function.name;
                            if (d.function?.arguments) tc.function.arguments += d.function.arguments;
                        }
                    }
                }
            }

            this.logger.info(
                { chunkCount, fullTextLength: fullText.length, toolCallsCount: toolCalls.length },
                "[DEBUG] Stream complete"
            );

            // Record assistant turn
            if (fullText || toolCalls.length > 0) {
                const assistantMessage: any = { role: "assistant", content: fullText || null };
                if (toolCalls.length > 0) assistantMessage.tool_calls = toolCalls;
                this.sessions.appendMessage(session.id, assistantMessage);
                messages.push(assistantMessage);
            }

            if (toolCalls.length === 0) break;

            // Execute tool calls
            this.bridge.sendStatus(session.socket, {
                type: "chat-status",
                sessionId: session.id,
                text: "Working…",
            });

            for (const toolCall of toolCalls) {
                const toolName = toolCall.function.name;
                let toolResult: string;

                try {
                    if (toolName === "execute_code") {
                        const args = JSON.parse(toolCall.function.arguments);
                        this.logger.info({ code: args.code?.substring(0, 200) }, "[DEBUG] execute_code");
                        toolResult = await this.executeCode(args.code);
                        this.logger.info({ result: toolResult.substring(0, 200) }, "[DEBUG] execute_code result");

                        // Brief pause so canvas renders before the LLM follow-up streams
                        this.bridge.sendStatus(session.socket, {
                            type: "chat-status",
                            sessionId: session.id,
                            text: "Done! Check your canvas.",
                        });
                        await new Promise((r) => setTimeout(r, 500));
                        this.bridge.sendStatus(session.socket, {
                            type: "chat-status",
                            sessionId: session.id,
                            text: "",
                        });
                    } else if (toolName === "get_context") {
                        const args = JSON.parse(toolCall.function.arguments || "{}");
                        this.logger.info({ scope: args.scope }, "[DEBUG] get_context");
                        toolResult = await this.getDocumentContext(args);
                    } else {
                        toolResult = `Unknown tool: ${toolName}`;
                    }
                } catch (error) {
                    const errMsg = error instanceof Error ? error.message : "Unknown error";
                    this.logger.error({ error: errMsg, toolName }, "[DEBUG] tool error");
                    toolResult = `Error: ${errMsg}`;
                }

                const toolMessage: any = {
                    role: "tool",
                    tool_call_id: toolCall.id,
                    content: toolResult,
                };
                this.sessions.appendMessage(session.id, toolMessage);
                messages.push(toolMessage);
            }
        }

        // Done
        this.bridge.sendStreamChunk(session.socket, {
            type: "chat-stream",
            sessionId: session.id,
            delta: "",
            done: true,
        });
        this.bridge.sendStatus(session.socket, {
            type: "chat-status",
            sessionId: session.id,
            text: "",
        });
    }

    // ---------------------------------------------------------------------------
    // Helpers
    // ---------------------------------------------------------------------------

    /**
     * Fetches document context from the plugin (pages, layers, selection, structure).
     * Returns a JSON string for injection into the system prompt, or empty string on failure.
     */
    private async getDocumentContext(params: {
        scope?: string;
        pageId?: string;
        shapeId?: string;
        maxDepth?: number;
    }): Promise<string> {
        try {
            const taskRequest = {
                id: `task_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
                task: "getDocumentContext",
                params: { scope: params.scope ?? "overview", ...params }
            };
            const result = await this.bridge.executePluginTask(taskRequest);
            if (result.success && result.data !== undefined) {
                return typeof result.data === "string" ? result.data : JSON.stringify(result.data, null, 2);
            }
            return result.error || "";
        } catch (error) {
            this.logger.warn({ error }, "getDocumentContext failed");
            return "";
        }
    }

    private async executeCode(code: string): Promise<string> {
        this.logger.info({ codeLength: code.length }, "[DEBUG] executeCode called");
        try {
            const taskRequest = {
                id: `task_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
                task: "executeCode",
                params: { code }
            };
            const result = await this.bridge.executePluginTask(taskRequest);
            this.logger.info({ taskId: taskRequest.id, success: result.success }, "[DEBUG] Plugin task result");

            if (result.success && result.data !== undefined) {
                const data = result.data as { result?: unknown; log?: string };
                const log = data?.log ? `\nLog:\n${data.log}` : "";
                const out = data?.result !== undefined ? String(data.result) : JSON.stringify(data);
                return out + log;
            }
            return result.error || "Code executed but returned no result";
        } catch (error) {
            const msg = error instanceof Error ? error.message : "Unknown error";
            return `Error executing code: ${msg}`;
        }
    }
}
