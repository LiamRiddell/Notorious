/// <reference no-default-lib="true" />
/// <reference lib="deno.worker" />
/**
 * @module
 * A stand-in checker for the stripper's bound tests: it reports ready as the real one does, then
 * answers each script by its text. `slow:<ms>` holds the thread that long (SLOW_MS for a plain
 * `slow`) before it answers, as a costly check does, `crash` throws, `retire` answers and asks to be ended, and anything else is
 * answered as JavaScript at once.
 */
import { adoptWorkerLife, idleIfStopped, markBusy } from "@notorious/protocol/workerLife";

const send: (message: unknown) => void = self.postMessage.bind(self);

/**
 * How long a plain `slow` holds the thread: past the stripper's deadline, but not forever, since
 * ending a busy worker does not stop it.
 */
const SLOW_MS = 3_000;

/**
 * Counts the turns `slow` spins, so its loop has a body; read by nothing else.
 */
let turns = 0;

self.onmessage = (event: MessageEvent<unknown>) => {
  if (adoptWorkerLife(event.data)) return;
  if (typeof event.data !== "string") return;
  markBusy();
  try {
    answer(event.data);
  } finally {
    idleIfStopped();
  }
};

/**
 * Answers one request, as the real checker does.
 */
function answer(text: string): void {
  const data = text;
  const request: unknown = JSON.parse(data);
  if (typeof request !== "object" || request === null) return;
  const id: unknown = Reflect.get(request, "id");
  const source: unknown = Reflect.get(request, "source");
  if (typeof source === "string" && source.startsWith("slow")) {
    const until = performance.now() + (Number(source.slice(5)) || SLOW_MS);
    while (performance.now() < until) turns += 1;
  }
  if (source === "crash") throw new TypeError("the stand-in checker was asked to crash");
  const retire = source === "retire" ? { retire: true } : {};
  send(JSON.stringify({ id, ok: true, code: source, ...retire }));
}

send(JSON.stringify({ type: "ready" }));
