// Lets Node run the Worker's TypeScript directly: its imports leave off ".ts" (wrangler's bundler adds it).
// Used as: node --import ./tests/register.mjs <test file>
import { registerHooks } from "node:module";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "cloudflare:workers") return nextResolve(new URL("./cloudflare.mjs", import.meta.url).href, context);
    try {
      return nextResolve(specifier, context);
    } catch (error) {
      if (specifier.startsWith(".") && !specifier.endsWith(".ts")) return nextResolve(`${specifier}.ts`, context);
      throw error;
    }
  },
});
