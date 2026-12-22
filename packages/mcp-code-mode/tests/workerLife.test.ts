/**
 * Code Mode's workers share a life with their supervisor (ADR-0451): a host or checker that
 * `Worker.terminate()` cannot end is counted a runaway in Code Mode's own ledger, and with two
 * standing no other is started, so a refusal is answered calmly and a run goes ahead once they end.
 * Those runaways never count against the core's, so no script can make the app restart (F1). A stopped isolate host that
 * was idle leaves no runaway.
 */
import { assert, assertEquals } from "@std/assert";
import {
  assertMayStart,
  forgetRunaways,
  LIFE,
  newWorkerLife,
  onRunaways,
  runawayCount,
  stopWorker,
} from "@notorious/protocol/workerLife";
import { IsolateLoader } from "../module.ts";
import { CODE_MODE_LEDGER, codeModeRunaways } from "../src/runawayLedger.ts";
import { FakeBoard } from "./fakeBindings.ts";

/**
 * A life that says its worker is running, stopped with a short grace: counted a runaway.
 */
async function runaway(): Promise<Int32Array> {
  const life = newWorkerLife();
  Atomics.store(life, 0, LIFE.BUSY);
  assertEquals(
    await stopWorker(life, () => {}, { part: "agent", graceMs: 10, ledger: CODE_MODE_LEDGER }),
    "runaway",
  );
  return life;
}

Deno.test("worker life: hosts that end idle leave no runaway", async () => {
  forgetRunaways();
  const loader = new IsolateLoader({ spare: false });
  try {
    for (let run = 0; run < 3; run += 1) {
      const result = await loader.run("return 1;", new FakeBoard().bindings(), { key: "a" });
      assertEquals(result.returned, 1);
    }
    // A run that ends by its CPU limit stops in the engine, so its host is idle again too.
    const spun = await loader.run("for (;;) {}", new FakeBoard().bindings(), {
      key: "a",
      limits: { cpuMs: 200 },
    });
    assertEquals(spun.error?.code, "codemode.cpu-time");
  } finally {
    await loader.close();
  }
  await new Promise((resolve) => setTimeout(resolve, 400));
  assertEquals(codeModeRunaways(), 0);
});

Deno.test("worker life: with two runaways standing a run is refused calmly, then goes ahead", async () => {
  forgetRunaways();
  const first = await runaway();
  const second = await runaway();
  const loader = new IsolateLoader({ spare: false });
  try {
    const refused = await loader.run("return 1;", new FakeBoard().bindings(), { key: "a" });
    assertEquals(refused.error?.code, "codemode.isolate");
    assert(!refused.ok);
    // One ends, one runaway is tolerated, and the run goes ahead.
    Atomics.store(first, 0, LIFE.IDLE);
    const ahead = await loader.run("return 2;", new FakeBoard().bindings(), { key: "a" });
    assertEquals(ahead.returned, 2);
  } finally {
    Atomics.store(second, 0, LIFE.IDLE);
    await loader.close();
    forgetRunaways();
  }
});

Deno.test("worker life: Code Mode runaways pause Code Mode and never touch the core's ledger", async () => {
  forgetRunaways();
  let told = 0;
  const stopListening = onRunaways(() => told += 1);
  const lives = [await runaway(), await runaway(), await runaway(), await runaway()];
  try {
    assertEquals(codeModeRunaways(), 4);
    // The core's own count is untouched: it starts workers, and no listener is told to restart.
    assertEquals(runawayCount(), 0);
    assertMayStart("core");
    assertEquals(told, 0);
    // Code Mode, though, starts no more, and says it is paused.
    const loader = new IsolateLoader({ spare: false });
    try {
      const paused = await loader.run("return 1;", new FakeBoard().bindings(), { key: "a" });
      assertEquals(paused.error?.code, "codemode.isolate");
      assertEquals(told, 0);
    } finally {
      await loader.close();
    }
  } finally {
    for (const life of lives) Atomics.store(life, 0, LIFE.IDLE);
    stopListening();
    forgetRunaways();
  }
  assertEquals(codeModeRunaways(), 0);
});
