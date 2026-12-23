/**
 * @module
 * A run's progress through the Core API (agent chat step 8, ADR-0538): the page follows `run/<id>`
 * and then asks `app.agent.run` with that id; the model worker's words and steps arrive on the topic
 * in order and before the answer, which holds the whole reply, and the topic closes with the run.
 * The turns here run over the real `HostTurns` with a scripted host, so a report that does not read, a
 * worker that dies and a Stop with a call waiting are read as the core reads them. Hostile and real
 * paths: a topic for a run nobody asked for, a window that follows another's run id, two runs at
 * once, a page that follows nothing, an end with a step open, and a host that fails mid stream.
 */
import { STICKY_CORE } from "#sticky-core";
import { assert, assertEquals, assertFalse } from "@std/assert";
import { join } from "@std/path";
import { AGENT_ANSWER, type CoreEvent } from "@notorious/protocol";
import { RUN_PROGRESS_VERSION } from "@notorious/protocol/runProgress";
import { check } from "@notorious/validation";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore } from "../src/appCore.ts";
import { PageBridge } from "../src/pageBridge.ts";
import { MemoryKeyStore } from "../src/keyStore.ts";
import { HostTurns } from "../src/hostTurns.ts";
import type { WorkerMessage } from "../src/coreMessages.ts";
import type { ModelSource } from "../src/modelSourcePort.ts";
import { ask, command, cursorNow, follow, recordOf, refusalOf, send } from "../testing.ts";
import { AI_AGENT_STAND_INS } from "./aiAgentStandIns.ts";
import { setUpModel } from "./providerSetup.ts";
import { removeWithRetry } from "#test-kit";

const RUN = "run-0123456789-a";
const OTHER = "run-0123456789-b";

/**
 * A scripted host: each `turn.start` it is sent plays the next script of `scripts` through the
 * turns' `heard`, as the shell host's reports would arrive.
 */
function host(scripts: ReadonlyArray<(say: (report: unknown) => void, id: number) => void>) {
  let next = 1;
  let played = 0;
  const posted: WorkerMessage[] = [];
  const turns: HostTurns = new HostTurns(true, (message) => {
    posted.push(message);
    if (message.type !== "turn.start") return;
    const script = scripts[Math.min(played, scripts.length - 1)];
    played += 1;
    queueMicrotask(() => script?.((report) => turns.heard(message.id, report), message.id));
  }, () => next++);
  const models: ModelSource = {
    available: true,
    turns,
    complete: () => Promise.resolve({ ok: false, reason: "The provider could not be reached." }),
  };
  return { models, posted, turns };
}

/**
 * A core with a model added and a vault open, closed after `run`.
 */
async function withCore(
  models: ModelSource,
  run: (core: AppCore, bridge: PageBridge, model: string) => Promise<void>,
): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-run-topic-" }));
  // The core is the real one, with the scripted host's turns as its model source.
  const core = await AppCore.start({
    ...STICKY_CORE,
    appState: new MemoryAppState(),
    person: "Sam",
    defaultLocation: join(root, "Documents"),
    keyStore: new MemoryKeyStore(),
    models,
    pluginCommands: [AI_AGENT_STAND_INS],
  }, () => newId());
  const bridge = new PageBridge(core);
  try {
    const model = await setUpModel(core, {
      provider: "hosted",
      model: "gpt-5",
      endpoint: "https://models.example.com/v1",
      key: "sk-SECRETKEY-0123456789",
    });
    await ask(bridge, command("app.vault.create", { name: "Trip", location: join(root, "Trip") }));
    await run(core, bridge, model);
  } finally {
    bridge.close();
    await core.close();
    await removeWithRetry(root);
  }
}

/**
 * Asks the agent with `run` as the id the page follows.
 */
function runCommand(model: string, run: string | undefined, question = "What next?") {
  return command("app.agent.run", { model, question, ...(run === undefined ? {} : { run }) });
}

/**
 * The events of `run/<id>` the bridge holds after `cursor`, once the answer has come.
 */
async function topicEvents(bridge: PageBridge, cursor: number, run: string): Promise<CoreEvent[]> {
  const now = await cursorNow(bridge);
  if (now === cursor) return [];
  return (await bridge.next(cursor)).events.filter((event) => event.topic === `run/${run}`);
}

Deno.test("run topic: the page follows the run, hears its words and steps in order, and the topic closes with the end", async () => {
  const { models } = host([(say) => {
    say({ kind: "event", event: { type: "text", text: "Adding " } });
    say({
      kind: "event",
      event: { type: "step.start", callId: "c1", name: "board.block.add", count: 1 },
    });
    say({
      kind: "event",
      event: { type: "step.end", callId: "c1", outcome: "done", sentence: "" },
    });
    say({ kind: "event", event: { type: "text", text: "a note." } });
    say({ kind: "ended", outcome: "answered", code: null });
  }]);
  await withCore(models, async (_core, bridge, model) => {
    const cursor = await cursorNow(bridge);
    await follow(bridge, `run/${RUN}`);
    const answer = check(AGENT_ANSWER, await ask(bridge, runCommand(model, RUN)));
    assert(answer.ok);
    assertEquals(answer.value.answer.text, "Adding a note.");
    const events = await topicEvents(bridge, cursor, RUN);
    assertEquals(events.map((event) => event.name), [
      "run.snapshot",
      "run.text",
      "run.step.start",
      "run.step.end",
      "run.text",
      "run.end",
    ]);
    assertEquals(events[0]?.data, { run: RUN, version: RUN_PROGRESS_VERSION, at: 0 });
    assertEquals(events.map((event) => event.seq), [1, 2, 3, 4, 5, 6]);
    // The words that streamed are the reply, joined.
    const words = events.filter((event) => event.name === "run.text").map((event) =>
      String(recordOf(event.data)["text"])
    );
    assertEquals(words.join(""), answer.value.answer.text);
    // The topic is closed with the run: following it again starts a fresh one, and a run after the
    // end finds nobody listening.
    assertFalse(bridge.topics.includes(`run/${RUN}`));
  });
});

Deno.test("run topic: a run the page does not follow answers as before and sends nothing", async () => {
  const { models } = host([(say) => {
    say({ kind: "event", event: { type: "text", text: "Hi" } });
    say({ kind: "ended", outcome: "answered", code: null });
  }]);
  await withCore(models, async (_core, bridge, model) => {
    const cursor = await cursorNow(bridge);
    const answer = check(AGENT_ANSWER, await ask(bridge, runCommand(model, undefined)));
    assert(answer.ok);
    assertEquals(answer.value.answer.text, "Hi");
    assertEquals(await topicEvents(bridge, cursor, RUN), []);
  });
});

Deno.test("run topic: hostile: an id that is not one is refused as a topic and ignored as a run id", async () => {
  const { models } = host([(say) => {
    say({ kind: "event", event: { type: "text", text: "Hi" } });
    say({ kind: "ended", outcome: "answered", code: null });
  }]);
  await withCore(models, async (_core, bridge, model) => {
    for (
      const bad of ["run/short", "run/../../x", `run/${"x".repeat(65)}`, "run/a b c d e f g h"]
    ) {
      const reply = await send(bridge, { type: "subscribe", id: 9_000, topic: bad, after: null });
      assertFalse(reply.ok, bad);
    }
    // The command's schema refuses an id of another shape by name.
    const refused = await send(bridge, runCommand(model, "../../etc/passwd"));
    assertFalse(refused.ok);
    assert(refusalOf(refused).length > 0);
  });
});

Deno.test("run topic: two runs at once each hear only their own words", async () => {
  // The first run keeps talking after the second has started and ended.
  let first: ((report: unknown) => void) | null = null;
  // The host hands its scripts out in the order runs reach it, so the second run is asked for only
  // once the first has its script, however slow the machine is.
  const firstStarted = Promise.withResolvers<void>();
  const { models } = host([
    (say) => {
      first = say;
      firstStarted.resolve();
      say({ kind: "event", event: { type: "text", text: "ONE-a " } });
    },
    (say) => {
      say({ kind: "event", event: { type: "text", text: "TWO " } });
      say({ kind: "ended", outcome: "answered", code: null });
      queueMicrotask(() => {
        first?.({ kind: "event", event: { type: "text", text: "ONE-b" } });
        first?.({ kind: "ended", outcome: "answered", code: null });
      });
    },
  ]);
  await withCore(models, async (_core, bridge, model) => {
    const cursor = await cursorNow(bridge);
    await follow(bridge, `run/${RUN}`);
    await follow(bridge, `run/${OTHER}`);
    const [one, two] = await Promise.all([
      ask(bridge, runCommand(model, RUN, "One")),
      (async () => {
        await firstStarted.promise;
        return await ask(bridge, runCommand(model, OTHER, "Two"));
      })(),
    ]);
    assert(check(AGENT_ANSWER, one).ok && check(AGENT_ANSWER, two).ok);
    const wordsOf = (events: CoreEvent[]) =>
      events.filter((event) => event.name === "run.text").map((event) =>
        String(recordOf(event.data)["text"])
      ).join("");
    assertEquals(wordsOf(await topicEvents(bridge, cursor, RUN)), "ONE-a ONE-b");
    assertEquals(wordsOf(await topicEvents(bridge, cursor, OTHER)), "TWO ");
  });
});

Deno.test("run topic: a host that dies in the middle of a step ends the run as failed with the step closed", async () => {
  const { models, turns } = host([(say) => {
    say({ kind: "event", event: { type: "text", text: "Starting " } });
    say({
      kind: "event",
      event: { type: "step.start", callId: "c1", name: "board.block.add", count: 1 },
    });
    // The worker dies: the host goes away and every turn ends as failed.
    queueMicrotask(() => turns.failAll());
  }]);
  await withCore(models, async (_core, bridge, model) => {
    const cursor = await cursorNow(bridge);
    await follow(bridge, `run/${RUN}`);
    const answer = check(AGENT_ANSWER, await ask(bridge, runCommand(model, RUN)));
    assert(answer.ok);
    assertFalse(answer.value.answer.ok);
    const events = await topicEvents(bridge, cursor, RUN);
    assertEquals(events.map((event) => event.name).slice(-3), [
      "run.step.start",
      "run.step.end",
      "run.end",
    ]);
    const end = recordOf(events.at(-1)?.data);
    assertEquals([end["outcome"], end["code"]], ["failed", "model.unreachable"]);
  });
});

Deno.test("run topic: a malformed chunk ends the turn as failed, calmly, and the next turn works", async () => {
  const { models, posted } = host([
    (say) => {
      say({ kind: "event", event: { type: "text", text: "Fine so far. " } });
      // A chunk that is not a report: the core drops it and ends the turn, telling the host to stop.
      say({ kind: "event", event: { type: "text", text: 42 } });
      say({ kind: "event", event: { type: "text", text: "never heard" } });
    },
    (say) => {
      say({ kind: "event", event: { type: "text", text: "Back again." } });
      say({ kind: "ended", outcome: "answered", code: null });
    },
  ]);
  await withCore(models, async (_core, bridge, model) => {
    const cursor = await cursorNow(bridge);
    await follow(bridge, `run/${RUN}`);
    const bad = check(AGENT_ANSWER, await ask(bridge, runCommand(model, RUN)));
    assert(bad.ok);
    assertFalse(bad.value.answer.ok);
    assertEquals(bad.value.answer.code, "model.unreachable");
    assert(posted.some((message) => message.type === "turn.stop"));
    const events = await topicEvents(bridge, cursor, RUN);
    assertEquals(events.at(-1)?.name, "run.end");
    assertFalse(events.some((event) => JSON.stringify(event.data).includes("never heard")));
    // The next turn runs, on a topic of its own.
    await follow(bridge, `run/${OTHER}`);
    const good = check(AGENT_ANSWER, await ask(bridge, runCommand(model, OTHER)));
    assert(good.ok);
    assertEquals(good.value.answer.text, "Back again.");
  });
});

Deno.test("run topic: Stop with a call waiting closes its step, ends as stopped and keeps the thread", async () => {
  // The host starts a call that waits for approval and never answers Stop.
  const { models } = host([(say) => {
    say({
      kind: "event",
      event: { type: "step.start", callId: "held", name: "board.block.delete", count: 1 },
    });
  }]);
  await withCore(models, async (core, bridge, model) => {
    const cursor = await cursorNow(bridge);
    await follow(bridge, `run/${RUN}`);
    const asking = ask(bridge, runCommand(model, RUN));
    await new Promise((resolve) => setTimeout(resolve, 50));
    assertEquals(core.stopAgents(), 1);
    // The host never answers Stop, so the core ends the turn as stopped after its grace.
    const answer = check(AGENT_ANSWER, await asking);
    assert(answer.ok);
    assertFalse(answer.value.answer.ok);
    assert(answer.value.answer.thread !== null);
    const events = await topicEvents(bridge, cursor, RUN);
    assertEquals(events.map((event) => event.name).slice(-3), [
      "run.step.start",
      "run.step.end",
      "run.end",
    ]);
    assertEquals(recordOf(events.at(-2)?.data)["outcome"], "closed");
    assertEquals(recordOf(events.at(-1)?.data)["outcome"], "stopped");
  });
});

Deno.test("run topic: a window that closes mid stream stops hearing and the run still ends", async () => {
  const { models } = host([(say) => {
    say({ kind: "event", event: { type: "text", text: "Begun " } });
    queueMicrotask(() => {
      say({ kind: "event", event: { type: "text", text: "and finished." } });
      say({ kind: "ended", outcome: "answered", code: null });
    });
  }]);
  await withCore(models, async (core, bridge, model) => {
    const other = new PageBridge(core);
    await follow(other, `run/${RUN}`);
    other.close();
    const answer = check(AGENT_ANSWER, await ask(bridge, runCommand(model, RUN)));
    assert(answer.ok);
    assertEquals(answer.value.answer.text, "Begun and finished.");
  });
});

Deno.test("run topic: a page of another window that follows the run's id hears nothing of it", async () => {
  const { models } = host([(say) => {
    say({ kind: "event", event: { type: "text", text: "Private words" } });
    say({ kind: "ended", outcome: "answered", code: null });
  }]);
  await withCore(models, async (core, bridge, model) => {
    // A second window follows the same id; the run is the first window's.
    // The first vault goes to a second window; the main window then shows another.
    const first = (await core.snapshot()).vault;
    assert(first !== null && first !== undefined);
    const path = join(first.path, "..", "Other");
    await core.runCommand("app.vault.create", { name: "Other", location: path });
    await core.openWindow("window-2", first.id, first.path);
    const second = new PageBridge(core, { window: "window-2" });
    try {
      const cursor = await cursorNow(second);
      await follow(second, `run/${RUN}`);
      await follow(bridge, `run/${RUN}`);
      const mine = check(AGENT_ANSWER, await ask(bridge, runCommand(model, RUN)));
      assert(mine.ok);
      const heard = (await topicEvents(second, cursor, RUN)).map((event) => event.name);
      // Its own snapshot, and nothing the run said.
      assertEquals(heard, ["run.snapshot"]);
    } finally {
      second.close();
    }
  });
});

Deno.test("run topic: a second run under an id that is running is refused by name and the first goes on", async () => {
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  const { models } = host([(say) => {
    say({ kind: "event", event: { type: "text", text: "First " } });
    void held.then(() => say({ kind: "ended", outcome: "answered", code: null }));
  }, (say) => say({ kind: "ended", outcome: "answered", code: null })]);
  await withCore(models, async (_core, bridge, model) => {
    const cursor = await cursorNow(bridge);
    await follow(bridge, `run/${RUN}`);
    const first = ask(bridge, runCommand(model, RUN, "One"));
    await new Promise((resolve) => setTimeout(resolve, 100));
    const refused = await send(bridge, runCommand(model, RUN, "Two"));
    assertFalse(refused.ok);
    release();
    assert(check(AGENT_ANSWER, await first).ok);
    const names = (await topicEvents(bridge, cursor, RUN)).map((event) => event.name);
    // One run's events only: one end, and the refused run added none.
    assertEquals(names.filter((name) => name === "run.end").length, 1);
  });
});
