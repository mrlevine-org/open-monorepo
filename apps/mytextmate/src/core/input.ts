// An input turns something arriving from outside into messages the core can act on.
export interface IncomingMessage {
  input: string; // which integration it came from, e.g. "Bandwidth"
  from: string; // sender address, e.g. a phone number
  body: string;
  receivedAt?: Date; // when the input itself got it, if it says, so /reflect can time the hop to the Worker
  messageId?: string; // the input's own ID for the text
  segments?: number; // how many parts it was billed as, for the admin park's cost (received texts are billed too)
}

// Whether a text out reached the phone, as the output reports it later (see store.recordDelivery).
export interface DeliveryReport {
  output: string; // e.g. "Bandwidth"
  address: string; // the number it went to
  delivered: boolean;
  error?: string; // why it was refused, e.g. "4432 rejected-forbidden-country"
  messageId?: string; // the output's ID for the text, as saved in messages.messageId
  segments?: number; // how many parts it was billed as, for the admin park's cost
}
