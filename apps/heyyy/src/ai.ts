// heyyy's AI: one model on Workers AI (ADR 0009). Change MODEL to switch models.
// Check a new model against the live catalog (`wrangler ai models list`): the docs pages lag behind removals.
import type { Brain, ToolCall } from "./change.ts";

export const MODEL = "@cf/deepseek-ai/deepseek-v4.1-flash-1017";
const MAX_OUTPUT_TOKENS = 4096;

// The Workers AI binding, as much of it as a turn needs.
export interface Ai {
  run(model: string, input: unknown): Promise<unknown>;
}

interface Completion {
  choices?: { message?: { content?: string | null; tool_calls?: ToolCall[] } }[];
}

export function workersBrain(ai: Ai): Brain {
  return {
    async next(messages, tools) {
      // The model's default reasoning is "high"; site edits are small, so ask for "low" to keep requests cheap.
      const output = (await ai.run(MODEL, { messages, tools, reasoning_effort: "low", max_completion_tokens: MAX_OUTPUT_TOKENS })) as Completion;
      const message = output.choices?.[0]?.message;
      if (!message) throw new Error("The AI sent no answer.");
      return { content: message.content ?? null, tool_calls: message.tool_calls ?? [] };
    },
  };
}
