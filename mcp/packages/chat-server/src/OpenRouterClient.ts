import OpenAI from "openai";
import type OpenAIType from "openai";
import pino from "pino";

/**
 * Thin wrapper around the OpenAI SDK configured for OpenRouter.
 */
export class OpenRouterClient {
    private readonly client: OpenAIType;
    private readonly model: string;
    private readonly logger = pino({ name: "OpenRouterClient" });

    constructor() {
        const apiKey = process.env.OPENROUTER_API_KEY;
        if (!apiKey) {
            throw new Error("OPENROUTER_API_KEY environment variable is required");
        }

        this.client = new OpenAI({
            apiKey,
            baseURL: process.env.OPENROUTER_BASE_URL ?? "https://openrouter.ai/api/v1",
        });

        this.model = process.env.OPENROUTER_MODEL ?? "anthropic/claude-sonnet-4.5";
        this.logger.info({ model: this.model, baseURL: this.client.baseURL }, "[DEBUG] OpenRouterClient initialized");
    }

    /**
     * Starts a streaming chat completion.
     *
     * The caller is responsible for iterating over the returned async iterable.
     */
    async createChatCompletionStream(
        params: OpenAI.ChatCompletionCreateParamsStreaming
    ): Promise<AsyncIterable<OpenAI.Chat.Completions.ChatCompletionChunk>> {
        const requestPayload = {
            model: this.model,
            stream: true,
            messages: params.messages?.map((m: any) => ({
                role: m.role,
                content: typeof m.content === "string" ? m.content.substring(0, 150) + (m.content.length > 150 ? "..." : "") : "[object]",
                tool_calls: m.tool_calls ? `[${m.tool_calls.length} calls]` : undefined
            })),
            tools: params.tools ? `[${Array.isArray(params.tools) ? params.tools.length : 0} tools]` : "none"
        };
        this.logger.info({ requestPayload }, "[DEBUG] OpenRouter API request");

        try {
            const stream = await this.client.chat.completions.create({
                ...params,
                model: this.model,
                stream: true,
            });

            let chunkIndex = 0;
            const self = this;
            const originalIterator = (stream as AsyncIterable<OpenAI.Chat.Completions.ChatCompletionChunk>)[Symbol.asyncIterator]();

            const loggingIterator = {
                async next() {
                    const result = await originalIterator.next();
                    if (!result.done && result.value) {
                        chunkIndex++;
                        const chunk = result.value as OpenAI.Chat.Completions.ChatCompletionChunk;
                        const choice = chunk.choices?.[0];
                        if (chunkIndex <= 2 || chunkIndex % 25 === 0) {
                            self.logger.debug(
                                {
                                    chunkIndex,
                                    hasContent: !!choice?.delta?.content,
                                    hasToolCalls: !!choice?.delta?.tool_calls,
                                    finishReason: choice?.finish_reason
                                },
                                "[DEBUG] OpenRouter stream chunk"
                            );
                        }
                    }
                    return result;
                }
            };

            return {
                [Symbol.asyncIterator]: () => loggingIterator
            } as AsyncIterable<OpenAI.Chat.Completions.ChatCompletionChunk>;
        } catch (error) {
            this.logger.error({ error, model: this.model }, "[DEBUG] OpenRouter API error");
            throw error;
        }
    }
}

