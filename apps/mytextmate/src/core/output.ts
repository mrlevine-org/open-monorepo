// An output delivers a message body to an address (a phone number today).
// Add a new output (e.g. Twilio) as an integration that implements this interface.
export interface Output {
  name: string;
  // The longest text it takes, in characters; a longer one is cut to fit before sending (see fit in send.ts).
  maxLength?: number;
  send(address: string, body: string): Promise<{ id: string }>;
}

// Thrown by an output when the same send might work later (a rate limit or outage), so the text is queued and retried.
export class RetryableSendError extends Error {}
