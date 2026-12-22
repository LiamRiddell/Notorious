/**
 * @module
 * The editing lease an open edit holds on its block (#143, ADR-0187): the lease on its own (begin
 * at once, renew after each answer, stop, end once, a refusal ends it and tells the editor, a
 * board that cannot be reached is tried again) and through the edit controller (an edit opens
 * with a lease and ends it after the typing reached the board, a refused begin ends the edit with
 * the text kept and says who holds the block, a removed block ends the lease, a host with no
 * lease opens as before).
 */
import "#sticky-page";
import { NO_STYLE } from "@notorious/model/blocks";
import { assert, assertEquals, assertFalse, assertRejects } from "@std/assert";
import { EDITING_RENEW_MS } from "@notorious/protocol";
import { PROTOTYPE_WORDS } from "#test-kit";
import type { Point, SceneBlock } from "@notorious/canvas";
import { EditController } from "../src/editing/editController/editController.ts";
import { type EditHost } from "../src/editing/editController/editTypes.ts";
import { EditLease, type LeaseOutcome } from "../src/editing/editLease.ts";
import type { EditOutcome, EditSession } from "../src/blocks/shared/contract.ts";
import { BridgeError } from "../src/bridge.ts";
import { FormatError } from "@notorious/validation/errors";

const TAKEN: LeaseOutcome = { ok: true };
const HELD: LeaseOutcome = { ok: false, locked: true, message: "Kai is editing this" };

/**
 * A fake board for a lease: the calls it received, the answers it gives, and timers fired when
 * told.
 */
function fakeLeaseHost(answer: (phase: "begin" | "end") => Promise<LeaseOutcome>) {
  const calls: string[] = [];
  const said: boolean[] = [];
  const timers = new Map<number, { callback: () => void; ms: number }>();
  let next = 0;
  const host = {
    lease: (id: string, phase: "begin" | "end") => {
      calls.push(`${phase} ${id}`);
      return answer(phase);
    },
    reconnecting: (on: boolean) => void said.push(on),
    later: (callback: () => void, ms: number) => {
      const key = next++;
      timers.set(key, { callback, ms });
      return () => void timers.delete(key);
    },
  };
  /**
   * Fires every timer set so far, answering the delays it had.
   */
  const fire = async (): Promise<number[]> => {
    const due = [...timers.entries()];
    timers.clear();
    for (const [, timer] of due) timer.callback();
    await settle();
    return due.map(([, timer]) => timer.ms);
  };
  return { host, calls, fire, timers, said };
}

/**
 * Lets the promises a call set going run.
 */
async function settle(): Promise<void> {
  for (let turn = 0; turn < 6; turn += 1) await Promise.resolve();
}

Deno.test("edit lease: begins at once and renews every 2 seconds, one after the last answer", async () => {
  const { host, calls, fire } = fakeLeaseHost(() => Promise.resolve(TAKEN));
  const lease = new EditLease("n1", host, () => {});
  lease.start();
  lease.start();
  await settle();
  assertEquals(calls, ["begin n1"], "started twice, begun once");
  assertEquals(await fire(), [EDITING_RENEW_MS]);
  assertEquals(await fire(), [EDITING_RENEW_MS]);
  assertEquals(calls, ["begin n1", "begin n1", "begin n1"]);
  assert(lease.running);
});

Deno.test("edit lease: a renewal waits for the begin before it to be answered", async () => {
  let answer: (outcome: LeaseOutcome) => void = () => {};
  const { host, calls, timers } = fakeLeaseHost(() => new Promise((resolve) => (answer = resolve)));
  const lease = new EditLease("n1", host, () => {});
  lease.start();
  await settle();
  assertEquals(timers.size, 0, "nothing is scheduled while a begin is on its way");
  answer(TAKEN);
  await settle();
  assertEquals([calls.length, timers.size], [1, 1]);
});

Deno.test("edit lease: stop ends the renewing and leaves the lock to lapse; end releases it once", async () => {
  const { host, calls, fire, timers } = fakeLeaseHost(() => Promise.resolve(TAKEN));
  const lease = new EditLease("n1", host, () => {});
  lease.start();
  await settle();
  lease.stop();
  assertEquals([timers.size, lease.running], [0, false]);
  await fire();
  assertEquals(calls, ["begin n1"], "no renewal after stop");
  await lease.end();
  await lease.end();
  assertEquals(calls, ["begin n1", "end n1"], "ended once");
  lease.start();
  await settle();
  assertEquals(calls.length, 2, "an ended lease does not start again");
});

Deno.test("edit lease: ending while a begin is on its way drops that begin's renewal", async () => {
  let answer: (outcome: LeaseOutcome) => void = () => {};
  const { host, calls, timers } = fakeLeaseHost((phase) =>
    phase === "end" ? Promise.resolve(TAKEN) : new Promise((resolve) => (answer = resolve))
  );
  const lease = new EditLease("n1", host, () => {});
  lease.start();
  await lease.end();
  answer(TAKEN);
  await settle();
  assertEquals(calls, ["begin n1", "end n1"]);
  assertEquals(timers.size, 0);
});

Deno.test("edit lease: a refusal because someone holds the block stops it and says so once", async () => {
  const lost: string[] = [];
  const { host, calls, fire } = fakeLeaseHost(() => Promise.resolve(HELD));
  const lease = new EditLease("n1", host, (message) => lost.push(message));
  lease.start();
  await settle();
  assertEquals(lost, ["Kai is editing this"]);
  assertFalse(lease.running);
  await fire();
  assertEquals(calls, ["begin n1"], "it does not ask again");
});

Deno.test("edit lease: a renewal refused later ends it the same way", async () => {
  let held = false;
  const lost: string[] = [];
  const { host, fire } = fakeLeaseHost(() => Promise.resolve(held ? HELD : TAKEN));
  const lease = new EditLease("n1", host, (message) => lost.push(message));
  lease.start();
  await settle();
  held = true;
  await fire();
  assertEquals(lost, ["Kai is editing this"]);
});

Deno.test("edit lease: other refusals and a board out of reach are tried again at the next beat", async () => {
  const outcomes: (LeaseOutcome | Error)[] = [
    new BridgeError("the core is busy"),
    { ok: false, locked: false, message: "too many commands" },
    TAKEN,
  ];
  const lost: string[] = [];
  const { host, calls, fire } = fakeLeaseHost(() => {
    const outcome = outcomes.shift() ?? TAKEN;
    return outcome instanceof Error ? Promise.reject(outcome) : Promise.resolve(outcome);
  });
  const lease = new EditLease("n1", host, (message) => lost.push(message));
  lease.start();
  await settle();
  await fire();
  await fire();
  assertEquals(calls.length, 3);
  assertEquals(lost, []);
  assert(lease.running);
});

Deno.test("edit lease: an end that cannot be sent is left to lapse, quietly", async () => {
  const { host } = fakeLeaseHost((phase) =>
    phase === "end" ? Promise.reject(new BridgeError("closed")) : Promise.resolve(TAKEN)
  );
  const lease = new EditLease("n1", host, () => {});
  lease.start();
  await settle();
  await lease.end();
});

Deno.test("edit lease: a block id made of a prototype word is just an id", async () => {
  for (const word of PROTOTYPE_WORDS) {
    const { host, calls } = fakeLeaseHost(() => Promise.resolve(TAKEN));
    const lease = new EditLease(word, host, () => {});
    lease.start();
    await settle();
    await lease.end();
    assertEquals(calls, [`begin ${word}`, `end ${word}`]);
  }
});

Deno.test("edit lease: a different renewal time is kept, and the default sits inside the 5 second lease", async () => {
  const { host, fire } = fakeLeaseHost(() => Promise.resolve(TAKEN));
  const lease = new EditLease("n1", host, () => {}, 500);
  lease.start();
  await settle();
  assertEquals(await fire(), [500]);
  assert(EDITING_RENEW_MS * 2 < 5_000);
});

/**
 * A sticky.
 */
function sticky(id: string): SceneBlock {
  return {
    id,
    kind: "sticky",
    x: 0,
    y: 0,
    w: 220,
    h: 200,
    title: "",
    text: "Pack",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
  };
}

/**
 * A controller over a fake board that takes leases and answers them as told.
 */
function editor(answer: (phase: "begin" | "end") => Promise<LeaseOutcome>, withLease = true) {
  // The board holds one sticky; the log keeps what the controller said, ended and asked for.
  const blocks = new Map([["s1", sticky("s1")]]);
  const log: string[] = [];
  const timers = new Set<() => void>();
  const holders = new Map<string, string>();
  const host: EditHost = {
    block: (id) => blocks.get(id),
    busy: () => false,
    lockedBy: (id) => holders.get(id),
    run: () => new Promise(() => {}),
    pin: () => {},
    selection: () => [],
    select: () => {},
    focusBoard: () => {},
    say: (message) => void log.push(`say ${message}`),
    later: (callback) => {
      timers.add(callback);
      return () => void timers.delete(callback);
    },
    toClient: (point: Point) => point,
    readable: () => {},
    reveal: () => {},
    listenToSurface: () => () => {},
    seq: () => 0,
    ...(withLease
      ? {
        lease: (id: string, phase: "begin" | "end") => {
          log.push(`lease ${phase} ${id}`);
          return answer(phase);
        },
      }
      : {}),
  };
  const instances = {
    flush: () => {},
    editStart: () => {},
    editEnd: (_session: EditSession, outcome: EditOutcome) =>
      void log.push(`end ${outcome.reason}`),
  };
  const controller = new EditController(host, instances);
  return { controller, log, timers, holders, blocks };
}

Deno.test("edit lease: an edit opens with a lease, renews it, and ends it once the typing is sent", async () => {
  const { controller, log, timers } = editor(() => Promise.resolve(TAKEN));
  assert(controller.enter({ item: "block", id: "s1" }, { entry: "end" }));
  await settle();
  assertEquals(log, ["lease begin s1"]);
  assertEquals(timers.size, 1, "a renewal is waiting");
  controller.leave("escape");
  assertEquals(timers.size, 0, "leaving stops the renewing");
  await settle();
  assertEquals(log.filter((line) => line.startsWith("lease")), ["lease begin s1", "lease end s1"]);
  assertEquals(controller.phase, "idle");
});

Deno.test("edit lease: a begin the board refuses ends the edit and names who holds the block", async () => {
  const { controller, log } = editor((phase) => Promise.resolve(phase === "begin" ? HELD : TAKEN));
  controller.enter({ item: "block", id: "s1" }, { entry: "end" });
  await settle();
  assertEquals(controller.phase, "idle");
  assert(log.includes("end lock-lost"), log.join("; "));
  assert(log.includes("say Kai is editing this"), log.join("; "));
});

Deno.test("edit lease: a block someone else is already editing asks for no lease", async () => {
  const { controller, log, holders } = editor(() => Promise.resolve(TAKEN));
  holders.set("s1", "Kai");
  assertFalse(controller.enter({ item: "block", id: "s1" }, { entry: "end" }));
  await settle();
  assertEquals(log, ["say Kai is editing this sticky"]);
});

Deno.test("edit lease: a block someone removes ends the lease with the edit", async () => {
  const { controller, log, blocks } = editor(() => Promise.resolve(TAKEN));
  controller.enter({ item: "block", id: "s1" }, { entry: "end" });
  await settle();
  blocks.delete("s1");
  controller.patched({ seq: 3, blocks: [], removed: ["s1"] });
  await settle();
  assertEquals(log.filter((line) => line.startsWith("lease")), ["lease begin s1", "lease end s1"]);
});

Deno.test("edit lease: a board that cannot be reached leaves the edit open", async () => {
  const { controller } = editor(() => Promise.reject(new BridgeError("the core restarted")));
  controller.enter({ item: "block", id: "s1" }, { entry: "end" });
  await settle();
  assertEquals(controller.phase, "editing");
  controller.leave("escape");
  await settle();
});

Deno.test("edit lease: a host with no lease opens and leaves as before", async () => {
  const { controller, log, timers } = editor(() => Promise.resolve(TAKEN), false);
  assert(controller.enter({ item: "block", id: "s1" }, { entry: "end" }));
  assertEquals(timers.size, 0);
  controller.leave("escape");
  await settle();
  assertEquals(log, ["end escape"]);
});

Deno.test("edit lease: entering a second block ends the first block's lease after its typing", async () => {
  const { controller, log, blocks } = editor(() => Promise.resolve(TAKEN));
  blocks.set("s2", sticky("s2"));
  controller.enter({ item: "block", id: "s1" }, { entry: "end" });
  await settle();
  controller.enter({ item: "block", id: "s2" }, { entry: "end" });
  await settle();
  // Each block's lease was begun, and the first was ended: the order of the end after the
  // second begin is the drain's to choose.
  const leases = log.filter((line) => line.startsWith("lease")).sort();
  assertEquals(leases, ["lease begin s1", "lease begin s2", "lease end s1"]);
});

Deno.test("edit lease: a board out of reach says reconnecting once, and back once the lock is its own", async () => {
  const outcomes: (LeaseOutcome | Error)[] = [
    TAKEN,
    new BridgeError("down"),
    new BridgeError("down"),
    TAKEN,
  ];
  const { host, fire, said } = fakeLeaseHost(() => {
    const outcome = outcomes.shift() ?? TAKEN;
    return outcome instanceof Error ? Promise.reject(outcome) : Promise.resolve(outcome);
  });
  const lease = new EditLease("n1", host, () => {});
  lease.start();
  await settle();
  assertEquals(said, []);
  await fire();
  await fire();
  assertEquals(said, [true], "told once, however many beats fail");
  await fire();
  assertEquals(said, [true, false]);
  assert(lease.running);
});

Deno.test("edit lease: someone who took the block while the board was away is named, not announced as back", async () => {
  const outcomes: (LeaseOutcome | Error)[] = [new BridgeError("down"), HELD];
  const lost: string[] = [];
  const { host, fire, said } = fakeLeaseHost(() => {
    const outcome = outcomes.shift() ?? TAKEN;
    return outcome instanceof Error ? Promise.reject(outcome) : Promise.resolve(outcome);
  });
  const lease = new EditLease("n1", host, (message) => lost.push(message));
  lease.start();
  await settle();
  await fire();
  assertEquals([said, lost], [[true], ["Kai is editing this"]]);
  assertFalse(lease.running);
});

Deno.test("edit lease: stopping while the board is away says nothing more", async () => {
  const { host, said } = fakeLeaseHost(() => Promise.reject(new BridgeError("down")));
  const lease = new EditLease("n1", host, () => {});
  lease.start();
  lease.stop();
  await settle();
  assertEquals(said, [], "a stopped lease announces nothing");
});

/**
 * A controller over a board where an agent holds the block, with Break lock wired to `breakLock`.
 */
function agentHeld(
  breakLock: (id: string) => Promise<{ ok: true } | { ok: false; message: string }>,
) {
  // A host that shows an agent holding the sticky and answers the break as the test says.
  const base = editor(() => Promise.resolve(TAKEN));
  const blocks = new Map([["s1", sticky("s1")]]);
  const holders = new Map<string, { name: string; kind: "person" | "agent" }>([
    ["s1", { name: "Scout", kind: "agent" }],
  ]);
  const log: string[] = [];
  const timers = new Set<() => void>();
  let action: { label: string; run(): void } | null = null;
  const host: EditHost = {
    block: (id) => blocks.get(id),
    busy: () => false,
    lockedBy: (id) => holders.get(id)?.name,
    lockHolder: (id) => holders.get(id),
    breakLock: (id) => {
      log.push(`break ${id}`);
      return breakLock(id);
    },
    run: () => new Promise(() => {}),
    pin: () => {},
    selection: () => [],
    select: () => {},
    focusBoard: () => {},
    say: (message, offered) => {
      action = offered ?? null;
      log.push(`say ${message}`);
    },
    later: (callback) => {
      timers.add(callback);
      return () => void timers.delete(callback);
    },
    toClient: (point: Point) => point,
    readable: () => {},
    reveal: () => {},
    listenToSurface: () => () => {},
    seq: () => 0,
  };
  const instances = { flush: () => {}, editStart: () => {}, editEnd: () => {} };
  const controller = new EditController(host, instances);
  const fire = async () => {
    for (const callback of [...timers]) {
      timers.delete(callback);
      callback();
    }
    await settle();
  };
  return { controller, log, holders, action: () => action, fire, base };
}

Deno.test("break lock: an agent's lock is offered to break, and breaking opens the edit asked for", async () => {
  const { controller, log, holders, action, fire } = agentHeld(() => Promise.resolve({ ok: true }));
  assertFalse(controller.enter({ item: "block", id: "s1" }, { entry: "end" }));
  assertEquals(log, ["say Scout is editing this sticky"]);
  assertEquals(action()?.label, "Break lock");
  action()?.run();
  await settle();
  assertEquals(log.at(-1), "break s1");
  // The board's lock table shows the block free a moment after the answer.
  assertEquals(controller.phase, "idle");
  holders.delete("s1");
  await fire();
  assertEquals(controller.phase, "editing");
});

Deno.test("break lock: a person's lock is not offered to break, and nor is a lock with no kind", () => {
  const { controller, log, holders, action } = agentHeld(() => Promise.resolve({ ok: true }));
  holders.set("s1", { name: "Sam", kind: "person" });
  assertFalse(controller.enter({ item: "block", id: "s1" }, { entry: "end" }));
  assertEquals([log, action()], [["say Sam is editing this sticky"], null]);
});

Deno.test("break lock: a refusal is said in the board's words and nothing opens", async () => {
  const { controller, log, action } = agentHeld(() =>
    Promise.resolve({ ok: false, message: "Sam is a person; ask them to release it" })
  );
  controller.enter({ item: "block", id: "s1" }, { entry: "end" });
  action()?.run();
  await settle();
  assertEquals(log.at(-1), "say Sam is a person; ask them to release it");
  assertEquals(controller.phase, "idle");
});

Deno.test("break lock: a board that cannot be reached, or a lock that stays shown, is said", async () => {
  const unreachable = agentHeld(() => Promise.reject(new BridgeError("down")));
  unreachable.controller.enter({ item: "block", id: "s1" }, { entry: "end" });
  unreachable.action()?.run();
  await settle();
  assertEquals(
    unreachable.log.at(-1),
    "say Could not break the lock on this sticky: the board could not be reached",
  );
  const stuck = agentHeld(() => Promise.resolve({ ok: true }));
  stuck.controller.enter({ item: "block", id: "s1" }, { entry: "end" });
  stuck.action()?.run();
  await settle();
  for (let turn = 0; turn < 25; turn += 1) await stuck.fire();
  assertEquals(
    stuck.log.at(-1),
    "say The lock on this sticky was broken, but the board has not shown it yet",
  );
  assertEquals(stuck.controller.phase, "idle");
});

Deno.test("break lock: a board closed while the lock is being broken opens nothing", async () => {
  const { controller, holders, action, fire } = agentHeld(() => Promise.resolve({ ok: true }));
  controller.enter({ item: "block", id: "s1" }, { entry: "end" });
  action()?.run();
  await settle();
  controller.close();
  holders.delete("s1");
  await fire();
  assertEquals(controller.phase, "idle");
});

Deno.test("edit lease: an end that fails for a fault of the page is thrown on, not left to lapse", async () => {
  const { host } = fakeLeaseHost((phase) =>
    phase === "end" ? Promise.reject(new TypeError("a fault of the page")) : Promise.resolve(TAKEN)
  );
  const lease = new EditLease("n1", host, () => {});
  lease.start();
  await settle();
  await assertRejects(() => lease.end(), TypeError, "a fault of the page");
});

Deno.test("edit lease: an end whose answer does not read is a core failure, left to lapse", async () => {
  const { host } = fakeLeaseHost((phase) =>
    phase === "end"
      ? Promise.reject(new FormatError({ message: "unreadable" }))
      : Promise.resolve(TAKEN)
  );
  const lease = new EditLease("n1", host, () => {});
  lease.start();
  await settle();
  await lease.end();
});
