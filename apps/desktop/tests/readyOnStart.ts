/**
 * @module
 * A stand-in core says it is ready once the host has told it to start, as the real core worker
 * does (#1565). The host may wait before it starts the worker (it probes the credential store
 * first, #1462), so a ready sent at once would reach no listener and the host would wait its whole
 * start time for one.
 */
import { delay } from "@notorious/common";

/**
 * Waits until the host has sent a `start` message among `sent`, then delivers `data` as the core
 * would answer it; refuses after about two seconds with none, so a host that never starts fails
 * its test at once.
 */
export async function deliverOnStart(
  sent: readonly unknown[],
  deliver: (data: unknown) => void,
  data: unknown,
): Promise<void> {
  const started = () =>
    sent.some((message) =>
      typeof message === "object" && message !== null && Reflect.get(message, "type") === "start"
    );
  for (let tries = 0; tries < 200 && !started(); tries++) await delay(10);
  if (!started()) throw new RangeError("the host never told the stand-in core to start");
  deliver(data);
}

/**
 * Delivers ready once the host has told the stand-in core to start.
 */
export function readyOnStart(
  sent: readonly unknown[],
  deliver: (data: unknown) => void,
): Promise<void> {
  return deliverOnStart(sent, deliver, { type: "ready", agentEndpoint: null });
}
