// heyyy's AI: one model on Workers AI (ADR 0008). Change MODEL to switch models.
import type { Brain, ToolCall } from "./change.ts";

export const MODEL = "@cf/zai-org/glm-5.3-flash";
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
      // Reasoning can't be turned off on this model, and its default is the most (and dearest), so ask for the least.
      const output = (await ai.run(MODEL, { messages, tools, reasoning_effort: "low", max_tokens: MAX_OUTPUT_TOKENS })) as Completion;
      const message = output.choices?.[0]?.message;
      if (!message) throw new Error("The AI sent no answer.");
      return { content: message.content ?? null, tool_calls: message.tool_calls ?? [] };
    },
  };
}
