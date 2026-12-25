/// <reference no-default-lib="true" />
/// <reference lib="deno.worker" />
/**
 * @module
 * A stand-in checker for the stripper's bound tests: it reports ready as the real one does, then
 * answers each script by its text. `slow:<ms>` works for that long (SLOW_MS for a plain
 * `slow`) before it answers, as a costly check does, `starved:<ms>` holds the thread that long and
 * gets nothing from the processor, as a check does on a busy computer, `crash` throws, `retire` answers and asks to be ended, and anything else is
 * answered as JavaScript at once.
 */
import { adoptWorkerLife, idleIfStopped, markBusy } from "@notorious/protocol/workerLife";

const send: (message: unknown) => void = self.postMessage.bind(self);

/**
 * How long a plain `slow` works: past the stripper's deadline, but not forever, since ending a busy
 * worker does not stop it.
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
 * How long this thread has had the processor, in milliseconds: its own time and not the clock's, so
 * a `slow` script is as costly on a busy computer as on a quiet one.
 */
function workedMs(): number {
  // Deno has it and the Node types this repository checks with do not yet.
  const process: object = Reflect.get(globalThis, "process");
  const use: { readonly user: number; readonly system: number } = Reflect
    .get(process, "threadCpuUsage")();
  return (use.user + use.system) / 1_000;
}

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
    const until = workedMs() + (Number(source.slice(5)) || SLOW_MS);
    while (workedMs() < until) turns += 1;
  }
  if (typeof source === "string" && source.startsWith("starved:")) {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Number(source.slice(8)));
  }
  if (source === "crash") throw new TypeError("the stand-in checker was asked to crash");
  const retire = source === "retire" ? { retire: true } : {};
  send(JSON.stringify({ id, ok: true, code: source, ...retire }));
}

send(JSON.stringify({ type: "ready" }));
