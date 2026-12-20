// Players sign in with any Google account (ADR 0005); a player is a student when their email is on the Canvas roster
// (ADR 0003). Ported from mrlevine-com/auth-mrlevine-com. Teacher email and password come later (#815).
import { betterAuth } from "better-auth";
import { withCloudflare } from "better-auth-cloudflare";
import { drizzle } from "drizzle-orm/d1";
import { schema } from "./db";

export function createAuth(env: Env, baseURL: string, cf: IncomingRequestCfProperties | undefined) {
  if (!env.BETTER_AUTH_SECRET) throw new Error("BETTER_AUTH_SECRET is not set.");
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) throw new Error("Google's client is not set.");

  return betterAuth({
    baseURL,
    basePath: "/api/auth",
    secret: env.BETTER_AUTH_SECRET,
    ...withCloudflare(
      {
        autoDetectIpAddress: true,
        geolocationTracking: false,
        // Only for the IP address on a session (rate limits). Geolocation stays off.
        cf: cf ?? {},
        d1: { db: drizzle(env.DB, { schema }), options: { usePlural: true } },
      },
      {
        socialProviders: {
          google: {
            clientId: env.GOOGLE_CLIENT_ID,
            clientSecret: env.GOOGLE_CLIENT_SECRET,
            prompt: "select_account",
          },
        },
        verification: { storeInDatabase: true },
        rateLimit: { enabled: true, storage: "database" },
      },
    ),
  });
}
