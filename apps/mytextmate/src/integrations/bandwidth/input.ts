import type { DeliveryReport, IncomingMessage } from "../../core/input";
import type { BandwidthConfig } from "./client";

interface BandwidthCallback {
  type: string;
  time?: string; // when Bandwidth got the text, e.g. "2026-10-27T18:30:00.123Z"
  to?: string; // on a delivery report: the number the text went to
  errorCode?: number;
  description?: string;
  message: { id?: string; from: string; text?: string; time?: string; segmentCount?: number };
}

// Delivery reports for texts we sent: "message-delivered", or "message-failed" for one a carrier refused (Bandwidth's
// FAILED and UNDELIVERED). Since move day they come to the same address as incoming texts.
export function parseBandwidthDeliveries(payload: unknown): DeliveryReport[] {
  const callbacks = (Array.isArray(payload) ? payload : [payload]) as BandwidthCallback[];
  return callbacks
    .filter((callback) => (callback?.type === "message-delivered" || callback?.type === "message-failed") && callback.to)
    .map((callback) => ({
      output: "Bandwidth",
      address: callback.to!,
      delivered: callback.type === "message-delivered",
      ...(callback.type === "message-failed" && { error: `${callback.errorCode ?? ""} ${callback.description ?? ""}`.trim() }),
      ...(callback.message?.id && { messageId: callback.message.id }),
      ...(typeof callback.message?.segmentCount === "number" && { segments: callback.message.segmentCount }),
    }));
}

// Bandwidth sends a list of callbacks; keep only incoming texts ("message-received").
// Delivery reports and other types are ignored here.
export function parseBandwidthCallbacks(payload: unknown): IncomingMessage[] {
  const callbacks = (Array.isArray(payload) ? payload : [payload]) as BandwidthCallback[];
  return callbacks
    .filter((callback) => callback?.type === "message-received")
    .map((callback) => {
      const receivedAt = new Date(callback.message.time ?? callback.time ?? "");
      return {
        input: "Bandwidth",
        from: callback.message.from,
        body: callback.message.text ?? "",
        ...(!isNaN(receivedAt.getTime()) && { receivedAt }),
        ...(callback.message.id && { messageId: callback.message.id }),
        ...(typeof callback.message.segmentCount === "number" && { segments: callback.message.segmentCount }),
      };
    });
}

// Bandwidth signs in to the callback URL with HTTP Basic auth. While the number is shared, the Lazy Texts forward
// sends the same login. Refuses everything if the login isn't set, so a missing secret can't open the door.
export async function isFromBandwidth(request: Request, config: BandwidthConfig): Promise<boolean> {
  if (!config.callbackUsername || !config.callbackPassword) return false;
  const expected = `Basic ${btoa(`${config.callbackUsername}:${config.callbackPassword}`)}`;
  return timingSafeEqual(request.headers.get("Authorization") ?? "", expected);
}

// Compares hashes, so how long it takes says nothing about how much of the login matched.
async function timingSafeEqual(a: string, b: string): Promise<boolean> {
  const encoder = new TextEncoder();
  const [hashA, hashB] = await Promise.all([a, b].map((text) => crypto.subtle.digest("SHA-256", encoder.encode(text))));
  return crypto.subtle.timingSafeEqual(hashA, hashB);
}
