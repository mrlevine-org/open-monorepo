// heyyy's entry point on Workers: the app from index.ts, plus the parts that only load on Workers.
import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";
import worker, { builder, runRequest, type Env } from "./index.ts";
import { sandboxBox } from "./sandbox-box.ts";

builder.box = (env, name) => sandboxBox(env.SANDBOX, name);
builder.editor = (env, name) => sandboxBox(env.SANDBOX, name);

// Runs one request in the background, so it finishes even if the owner closes the tab (#162).
// One step, never retried: a retry could ask the AI twice or commit twice. runRequest records its own
// outcome; a request whose Workflow dies shows as an error after 10 minutes (requests.ts).
export class RequestFlow extends WorkflowEntrypoint<Env, { id: string }> {
  async run(event: Readonly<WorkflowEvent<{ id: string }>>, step: WorkflowStep): Promise<void> {
    await step.do("answer the request", { retries: { limit: 0, delay: 0 }, timeout: "10 minutes" }, async () => {
      await runRequest(this.env, event.payload.id);
      return true;
    });
  }
}

// The Durable Object that runs each site's build container (wrangler.jsonc).
export { Sandbox } from "@cloudflare/sandbox";
export default worker;
