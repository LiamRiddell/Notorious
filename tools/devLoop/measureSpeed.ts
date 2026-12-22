/**
 * @module
 * Measures where the time goes from a message in the dev feedback panel to the updated page, on a
 * real `deno task page:dev` with the owner's own Claude Code (docs/architecture/dev-feedback.md,
 * "Speed", ADR-0638). It starts the page server on a spare port, listens to its live channel as a
 * tab would, sends one message that asks for a one-file style change, then a follow-up on the same
 * thread, and prints the marks the loop wrote for each run next to the moment the live channel
 * pushed the update. It edits and reverts `packages/app/src/crashDetails.tsx` in the checkout it
 * runs in, so run it only on a clean checkout of your own.
 *
 * ```text
 * deno run --allow-read --allow-write --allow-run --allow-env --allow-net \
 *   tools/devLoop/measureSpeed.ts <label> [rounds] [port]
 * ```
 *
 * ```mermaid
 * flowchart LR
 *   Harness --> Dev[deno task page:dev]
 *   Harness -->|message, reply| Store[(.feedback)]
 *   Store --> Loop[dev loop] --> Claude[claude]
 *   Dev -->|server-sent events| Harness
 *   Loop -->|timing.jsonl| Harness
 * ```
 */
import { fromFileUrl, join } from "@std/path";
import {
  fallbackWhenExpected,
  InvalidOperationError,
  TimeoutError,
} from "@notorious/validation/errors";
import { loggedFallback } from "@notorious/validation/errorReports";
import { FeedbackStore } from "../devFeedback/store.ts";
import { type TimingRecord } from "./timing.ts";

const ROOT = fromFileUrl(new URL("../../", import.meta.url));
const TARGET = "packages/app/src/crashDetails.tsx";
const FIRST_MESSAGE =
  `In ${TARGET}, the row of buttons near the top of the details (the div with justify-end) has a ` +
  "gap of var(--space-1). Make that gap var(--space-2). Change nothing else.";
const FOLLOW_UP = "Now make that same gap var(--space-3) instead.";

/**
 * One live event the harness saw, with the wall clock time it arrived.
 */
interface Seen {
  readonly at: number;
  readonly kind: string;
}

/**
 * What one scenario step measured, in milliseconds from the message.
 */
interface Reading {
  readonly step: "message" | "followUp";
  readonly firstStepMs: number | null;
  readonly firstPageEventMs: number | null;
  readonly lastPageEventMs: number | null;
  readonly fixedMs: number | null;
  readonly marks: TimingRecord | null;
}

async function sleep(ms: number): Promise<void> {
  await new Promise((done) => setTimeout(done, ms));
}

async function isUp(port: number): Promise<boolean> {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/`);
    await response.body?.cancel();
    return response.ok;
  } catch (error) {
    // The server is not listening yet, which is the answer; any other failure is not.
    return fallbackWhenExpected(error, false, TypeError);
  }
}

async function git(...args: string[]): Promise<void> {
  const out = await new Deno.Command("git", { args, cwd: ROOT, stdout: "null", stderr: "null" })
    .output();
  if (!out.success) throw new InvalidOperationError({ message: `git ${args[0] ?? ""} failed` });
}

/**
 * Listens to the live channel the way a tab does and keeps what it hears.
 */
function listen(port: number, seen: Seen[], signal: AbortSignal): void {
  void (async () => {
    const response = await fetch(`http://127.0.0.1:${port}/dev/events?tab=measure-tab-0001`, {
      signal,
    });
    const decoder = new TextDecoder();
    let rest = "";
    for await (const chunk of response.body ?? []) {
      rest += decoder.decode(chunk, { stream: true });
      const parts = rest.split("\n\n");
      rest = parts.pop() ?? "";
      for (const part of parts) {
        const kind = /"kind":"([a-z]+)"/.exec(part)?.[1];
        if (kind !== undefined) seen.push({ at: Date.now(), kind });
      }
    }
  })().catch((error: unknown) => loggedFallback(error, undefined, "process"));
}

async function timingLines(root: string): Promise<TimingRecord[]> {
  const text = await Deno.readTextFile(join(root, "timing.jsonl")).catch((error: unknown) =>
    loggedFallback(error, "", "process", Deno.errors.NotFound)
  );
  return text.split("\n").filter((line) => line !== "").map((line) => JSON.parse(line));
}

async function waitFor(condition: () => Promise<boolean>, ms: number): Promise<boolean> {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (await condition()) return true;
    await sleep(50);
  }
  return false;
}

/**
 * Waits for the run that starts after `runsBefore` timing lines to end, then reads the thread.
 */
async function read(
  store: FeedbackStore,
  id: string,
  step: Reading["step"],
  sent: number,
  seen: readonly Seen[],
  runsBefore: number,
): Promise<Reading> {
  const ended = await waitFor(
    async () => (await timingLines(store.root)).length > runsBefore,
    240_000,
  );
  const view = await store.get(id);
  const stepAt =
    view.history.filter((entry) =>
      entry.by !== "owner" && (entry.kind === "step" || entry.kind === "said") &&
      Date.parse(entry.at) >= sent
    ).map((entry) => Date.parse(entry.at))[0];
  const events = seen.filter((event) => event.at >= sent && event.kind !== "hello");
  const fixedAt = view.history.filter((entry) =>
    (entry.kind === "fixed" || entry.kind === "noted") && Date.parse(entry.at) >= sent
  ).map((entry) => Date.parse(entry.at)).at(-1);
  return {
    step,
    firstStepMs: stepAt === undefined ? null : stepAt - sent,
    firstPageEventMs: events[0] === undefined ? null : events[0].at - sent,
    lastPageEventMs: events.at(-1) === undefined ? null : (events.at(-1)?.at ?? sent) - sent,
    fixedMs: !ended || fixedAt === undefined ? null : fixedAt - sent,
    marks: ended ? (await timingLines(store.root)).at(runsBefore) ?? null : null,
  };
}

async function main(): Promise<void> {
  // The harness starts the page server, listens to it as a tab does, and then sends a message and
  // a follow-up each round, reading what the loop wrote for each; the checkout is put back after.
  const label = Deno.args[0] ?? "run";
  const rounds = Number(Deno.args[1] ?? "3");
  const port = Number(Deno.args[2] ?? "47630");
  await git("checkout", "--", TARGET);
  const dev = new Deno.Command(Deno.execPath(), {
    args: ["task", "page:dev"],
    cwd: ROOT,
    env: { NOTORIOUS_PAGE_PORT: String(port) },
    stdout: "null",
    stderr: "null",
  }).spawn();
  const stop = new AbortController();
  const readings: Reading[] = [];
  try {
    const up = await waitFor(() => isUp(port), 300_000);
    if (!up) throw new TimeoutError({ message: "the page server did not start" });
    await sleep(8_000);
    const seen: Seen[] = [];
    listen(port, seen, stop.signal);
    const store = new FeedbackStore(join(ROOT, ".feedback"));
    await store.open();
    for (let round = 0; round < rounds; round++) {
      let runs = (await timingLines(store.root)).length;
      const sent = Date.now();
      const item = await store.addMessage(FIRST_MESSAGE);
      readings.push(await read(store, item.id, "message", sent, seen, runs));
      await sleep(3_000);
      runs = (await timingLines(store.root)).length;
      const replied = Date.now();
      await store.addToThread(item.id, "replied", "owner", FOLLOW_UP);
      readings.push(await read(store, item.id, "followUp", replied, seen, runs));
      await sleep(3_000);
      await git("checkout", "--", TARGET);
      await sleep(6_000);
    }
  } finally {
    stop.abort();
    dev.kill();
    await git("checkout", "--", TARGET).catch((error: unknown) =>
      loggedFallback(error, undefined, "process")
    );
  }
  Deno.stdout.writeSync(
    new TextEncoder().encode(`${JSON.stringify({ label, readings }, null, 2)}\n`),
  );
}

if (import.meta.main) await main();
