// heyyy's entry point on Workers: the app from index.ts, plus the parts that only load on Workers.
import worker, { builder } from "./index.ts";
import { sandboxBox } from "./sandbox-box.ts";

builder.box = (env, name) => sandboxBox(env.SANDBOX, name);
builder.editor = (env, name) => sandboxBox(env.SANDBOX, name);

// The Durable Object that runs each site's build container (wrangler.jsonc).
export { Sandbox } from "@cloudflare/sandbox";
export default worker;
