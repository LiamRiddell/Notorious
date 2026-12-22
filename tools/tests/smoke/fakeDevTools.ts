/**
 * @module
 * A stand-in for a DevTools WebSocket, for the everyday run's tests (#1379): each request sent
 * is answered with the messages a test chooses, after the send returns, as a socket answers.
 */
import { fieldsOf, type Infer, number, read, text, unknownValue } from "@notorious/validation";
import type { DevToolsTransport } from "../../smoke/devTools.ts";

/**
 * A request the session sent, as the stand-in reads it.
 */
const SENT_REQUEST = fieldsOf({
  id: number({ min: 1, max: Number.MAX_SAFE_INTEGER, whole: true }),
  method: text({ max: 200 }),
  params: unknownValue(),
});

/**
 * One request the session sent.
 */
export type SentRequest = Infer<typeof SENT_REQUEST>;

/**
 * A transport that answers each request with what `answer` gives for it (a message's text, or
 * nothing to stay silent), and records what was sent.
 */
export function fakeTransport(
  answer: (request: SentRequest) => string[],
): { transport: DevToolsTransport; sent: string[]; closed: () => boolean } {
  const sent: string[] = [];
  let listener: (message: string) => void = () => {};
  let closed = false;
  return {
    sent,
    closed: () => closed,
    transport: {
      send: (message) => {
        sent.push(message);
        const request = read(SENT_REQUEST, JSON.parse(message), "request");
        for (const reply of answer(request)) queueMicrotask(() => listener(reply));
      },
      listen: (heard) => listener = heard,
      close: () => closed = true,
    },
  };
}
