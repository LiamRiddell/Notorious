/**
 * @module
 * A stand-in Code Mode child for the loader's fault-injection tests (ADR-0319, ADR-0490): it
 * speaks the loader's line protocol over standard input and output, reports ready as the real one
 * does, then misbehaves the way its first argument asks. It is started as a child process with no
 * permission, like the real one.
 *
 * Faults at a run: `throws` (an uncaught error ends the process), `closes` (exits cleanly with
 * no answer), `exits` (exits with code 3), `killed` (ends its own process by a kill signal), `garbage` (a well-formed message with fields it may
 * not hold), `junk` (text that is not JSON), `floods` (one 10 MB message, past a message's
 * limit but under a line's), `oversized` (a 40 MB line, past the line limit), `chatty` (well
 * formed output messages past what a run may send), `hangs` (says nothing, ever), `wedges` (spins
 * in a loop that nothing interrupts, as a native call does), `allocates` (fills memory until its
 * V8 heap limit ends the process) and `spawns` (asks to start a process, which it may not).
 * At the start: `silent` (never says ready), `granted` (reports a permission granted) and
 * `crashes` (exits before ready). Two faults are of a host reused after a clean run: it ends each
 * run well, then stays silent when asked for its next isolate (`stuck`) or reports a permission
 * granted then (`grantedLater`).
 */
import { lineOf, LineReader } from "../../src/processLines.ts";

const fault = Deno.args[0] ?? "throws";
const encoder = new TextEncoder();

/**
 * Each permission's state as the real isolate reports it; `granted` holds read in full.
 */
const permissions = {
  read: fault === "granted" ? "granted" : "denied",
  write: "denied",
  net: "denied",
  env: "denied",
  run: "denied",
  ffi: "denied",
  sys: "denied",
  import: "denied",
};

function send(text: string): void {
  Deno.stdout.writeSync(lineOf(text));
}

/**
 * A host that ends each run well and fails only when asked for its next isolate.
 */
function reusedHost(text: string): void {
  if (!text.includes('"prepare"')) {
    send(JSON.stringify({ type: "done", ok: true, cpuMs: 0 }));
    return;
  }
  if (fault === "stuck") return;
  send(JSON.stringify({
    type: "ready",
    permissions: { ...permissions, net: "granted" },
    startMs: 1,
  }));
}

/**
 * Spins in a loop nothing interrupts: the process is ended only by being killed.
 */
function wedge(): never {
  let turns = 0;
  for (;;) turns += 1;
}

/**
 * Fills memory until the V8 heap limit ends the process.
 */
function allocate(): never {
  const held: number[][] = [];
  for (;;) held.push(new Array(1_000_000).fill(1));
}

/**
 * Misbehaves as a run asks.
 */
function misbehave(): void {
  if (fault === "throws") throw new RangeError("a fault injected mid-run");
  if (fault === "garbage") send(JSON.stringify({ type: "call", id: -1, name: 7 }));
  if (fault === "junk") send("this is not JSON {");
  if (fault === "closes") Deno.exit(0);
  if (fault === "exits") Deno.exit(3);
  if (fault === "killed") Deno.kill(Deno.pid, "SIGKILL");
  if (fault === "floods") send("x".repeat(10_000_000));
  if (fault === "oversized") Deno.stdout.writeSync(encoder.encode("x".repeat(40_000_000)));
  if (fault === "wedges") wedge();
  if (fault === "allocates") allocate();
  if (fault === "spawns") {
    const outcome = new Deno.Command(Deno.execPath(), { args: ["--version"] }).outputSync();
    send(JSON.stringify({ type: "done", ok: true, returned: outcome.code, cpuMs: 0 }));
  }
  // Well-formed output, one message after another, past what a run may send (H2).
  if (fault === "chatty") {
    for (let index = 0; index < 5_000; index += 1) {
      send(JSON.stringify({ type: "output", lines: ["x"], omitted: 0 }));
    }
  }
}

/**
 * Takes one line from the loader.
 */
function heard(text: string, state: { started: boolean }): void {
  if (!state.started) {
    state.started = true;
    if (fault === "silent") return;
    if (fault === "crashes") Deno.exit(7);
    // A launcher's banner lines before the first message, as the packaged app prints them.
    if (fault === "banner") {
      send("Runtime loaded successfully from: C:\\app\\notorious.dll");
      send("Runtime started");
    }
    if (fault === "bannerFlood") {
      for (let line = 0; line < 50; line += 1) send("banner " + line);
    }
    send(JSON.stringify({ type: "ready", permissions, startMs: 1 }));
    return;
  }
  if (fault === "stuck" || fault === "grantedLater") return reusedHost(text);
  if (fault === "hangs") return;
  misbehave();
}

const state = { started: false };
const lines = new LineReader(64 * 1024 * 1024);
for await (const chunk of Deno.stdin.readable) {
  for (const line of lines.push(chunk)) heard(line, state);
}
