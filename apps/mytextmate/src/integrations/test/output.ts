import { type Output, RetryableSendError } from "../../core/output";

// Outputs for local runs only (ALLOW_TEST_SEND), so the every-minute jobs can be tried without texting anyone.
// "Test" always sends; "TestBusy" always refuses for now, like a rate limit. Give a test user a contact with one of them.
export const testOutputs: Record<string, Output> = {
  Test: {
    name: "Test",
    async send() {
      await new Promise((resolve) => setTimeout(resolve, 50)); // about as long as a real send
      return { id: `test-${crypto.randomUUID()}` };
    },
  },
  TestBusy: {
    name: "TestBusy",
    async send() {
      throw new RetryableSendError("TestBusy: refused for now");
    },
  },
};
