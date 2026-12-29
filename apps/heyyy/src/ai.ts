// heyyy's AI: one model on Workers AI (ADR 0009). Change MODEL to switch models.
// Check a new model against the live catalog (`wrangler ai models list`): the docs pages lag behind removals.
import type { Brain, ToolCall } from "./change.ts";
import type { SplitBrain } from "./split.ts";

export const MODEL = "@cf/deepseek-ai/deepseek-v4.1-flash-1214";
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

// Splits a request into one-thing parts (#175, ADR 0012). One tool, so the parts come back as data.
const PARTS_TOOL = {
  type: "function",
  function: {
    name: "give_parts",
    description: "Give the separate changes the request asks for, in the order to make them.",
    parameters: {
      type: "object",
      properties: {
        parts: { type: "array", items: { type: "string", description: "One change, in the owner's words, like \"Add an About page\"." } },
      },
      required: ["parts"],
    },
  },
} as const;

const SPLIT_SYSTEM = `You split a website owner's request into separate changes, so that each change does one thing.
- One thing is a change you could describe in one short line, like "Add an About page" or "Make the colors warmer".
- Most requests are one thing: give one part. Split only when they clearly ask for different things.
- Things that only make sense together stay one part, like "add a contact page and link to it from the menu".
- Keep the owner's words and every detail they gave: names, times, wording. Add nothing they didn't ask for.
- Put the parts in the order they should be made.
- Answer only by calling give_parts.`;

export function workersSplitBrain(ai: Ai): SplitBrain {
  return {
    async parts(request) {
      const output = (await ai.run(MODEL, {
        messages: [
          { role: "system", content: SPLIT_SYSTEM },
          { role: "user", content: request },
        ],
        tools: [PARTS_TOOL],
        reasoning_effort: "low",
        max_completion_tokens: 1024,
      })) as Completion;
      const call = output.choices?.[0]?.message?.tool_calls?.find((c) => c.function.name === "give_parts");
      if (!call) return null;
      return (JSON.parse(call.function.arguments) as { parts?: unknown }).parts;
    },
  };
}
