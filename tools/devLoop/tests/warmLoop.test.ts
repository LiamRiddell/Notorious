import { assert, assertEquals, assertFalse } from "@std/assert";
import { join } from "@std/path";
import { FeedbackStore } from "../../devFeedback/store.ts";
import { UNDO_MESSAGE } from "../../devFeedback/schema.ts";
import { runAgentLoop } from "../agent.ts";
import { type GateRunner } from "../gates.ts";
import { git } from "../snapshot.ts";
import { type TimingRecord } from "../timing.ts";
import { RECOVERY_NOTICE, RECOVERY_WORDS } from "../warmSession.ts";
import { FakeSession } from "./fakeSession.ts";

import { removeWithRetry } from "#test-kit";
async function repository(): Promise<string> {
  const root = await Deno.makeTempDir({ prefix: "devloop-warm-" });
  await git(root, ["init", "-q"]);
  // A hermetic repository: the machine's autocrlf setting must not change the bytes a test reads back.
  await git(root, ["config", "core.autocrlf", "false"]);
  await git(root, ["config", "user.email", "t@example.com"]);
  await git(root, ["config", "user.name", "t"]);
  await Deno.writeTextFile(join(root, "a.txt"), "one\n");
  await git(root, ["add", "-A"]);
  await git(root, ["commit", "-q", "-m", "first"]);
  return root;
}

async function waitFor(condition: () => Promise<boolean>, ms = 20_000): Promise<boolean> {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (await condition()) return true;
    await new Promise((done) => setTimeout(done, 50));
  }
  return false;
}

const RESULT = JSON.stringify({ type: "result", subtype: "success", result: "Changed a.txt." });

function toolUse(id: string, name: string, input: Record<string, string>): string {
  const block = { type: "tool_use", id, name, input };
  return JSON.stringify({ type: "assistant", message: { content: [block] } });
}

function toolResult(id: string): string {
  const block = { type: "tool_result", tool_use_id: id, content: "ok" };
  return JSON.stringify({ type: "user", message: { content: [block] } });
}

/**
 * What a scenario is given: the repository, the store and the sessions the loop started.
 */
interface World {
  readonly repo: string;
  readonly store: FeedbackStore;
  readonly made: FakeSession[];
  readonly gateCalls: string[][];
}

/**
 * Runs `body` against a loop whose warm sessions are stand-ins. By default each turn edits a.txt (the
 * file holds the turn count) and ends well; `script` replaces what a session does on a turn.
 */
async function inWorld(
  body: (world: World, stop: AbortController, loop: Promise<void>) => Promise<void>,
  script?: (index: number, turn: number, session: FakeSession, repo: string) => void,
): Promise<void> {
  const repo = await repository();
  const storeRoot = await Deno.makeTempDir({ prefix: "devloop-store-" });
  try {
    const store = new FeedbackStore(storeRoot);
    await store.open();
    // The loop is given no runner, so it makes a pool of warm sessions; each is a stand-in, kept in
    // `made` so a test can read what it was sent, and the checks are counted.
    const made: FakeSession[] = [];
    const gateCalls: string[][] = [];
    const gates: GateRunner = (_root, files) => {
      gateCalls.push(files.map((file) => file.path));
      return Promise.resolve([{ name: "lint", passed: true, output: "" }]);
    };
    const stop = new AbortController();
    const loop = runAgentLoop({
      store,
      root: repo,
      signal: stop.signal,
      statusPath: join(storeRoot, "missing.json"),
      buildWaitMs: 10,
      gates,
      warmSpawn: () => {
        const index = made.length;
        const session = new FakeSession((turn, self) => {
          if (script !== undefined) return script(index, turn, self, repo);
          void editAndAnswer(repo, turn, self);
        });
        made.push(session);
        return session;
      },
    });
    await body({ repo, store, made, gateCalls }, stop, loop);
    stop.abort();
    await loop;
  } finally {
    await removeWithRetry(repo);
    await removeWithRetry(storeRoot);
  }
}

async function editAndAnswer(repo: string, turn: number, session: FakeSession): Promise<void> {
  session.say(toolUse(`toolu_${turn}`, "Edit", { file_path: "a.txt" }));
  await Deno.writeTextFile(join(repo, "a.txt"), `turn ${turn}\n`);
  session.say(toolResult(`toolu_${turn}`));
  session.say(RESULT);
}

async function fixed(store: FeedbackStore, id: string, count = 1): Promise<boolean> {
  return await waitFor(async () => {
    const view = await store.get(id);
    const notes = view.history.filter((entry) => entry.kind === "fixed" || entry.kind === "noted");
    return view.status === "fixed" && notes.length >= count;
  });
}

/**
 * The first line of the store's timing log, which the loop writes just after it says fixed.
 */
async function firstTiming(store: FeedbackStore) {
  const read = async () => (await readTimings(join(store.root, "timing.jsonl")))[0];
  assert(await waitFor(async () => (await read()) !== undefined), "the timing is written");
  return await read();
}

function sentText(session: FakeSession | undefined): string {
  return (session?.received ?? []).join("\n");
}

Deno.test("warm loop: a reply on a thread reaches its warm session as a short follow-up, in one process", async () => {
  await inWorld(async ({ store, made }) => {
    const asked = await store.addMessage("make a.txt say turn");
    assert(await fixed(store, asked.id));
    await store.addToThread(asked.id, "replied", "owner", "now make it louder");
    assert(await waitFor(() => Promise.resolve((made[0]?.received.length ?? 0) >= 2)));
    assert(await waitFor(async () => (await store.get(asked.id)).history.at(-1)?.kind === "noted"));
    assertEquals(made.length, 1);
    const [first, second] = made[0]?.received ?? [];
    assert(first?.includes("coding agent of the Notorious dev loop"));
    assert(second?.includes("now make it louder"));
    // The follow-up is short: the whole rules and the first request are not sent again.
    assertFalse(second?.includes("coding agent of the Notorious dev loop"));
    assertFalse(second?.includes("make a.txt say turn"));
  });
});

Deno.test("warm loop: two threads each get a session, and neither sees the other's request", async () => {
  await inWorld(async ({ store, made, repo }) => {
    const first = await store.addMessage("alpha request about the title");
    assert(await fixed(store, first.id));
    // The loop asks before it works on a checkout with uncommitted files, so the first change is kept.
    await git(repo, ["add", "-A"]);
    await git(repo, ["commit", "-q", "-m", "first change"]);
    const second = await store.addMessage("beta request about the footer");
    assert(await fixed(store, second.id));
    assertEquals(made.length, 2);
    assertFalse(sentText(made[0]).includes("beta request"));
    assertFalse(sentText(made[1]).includes("alpha request"));
  });
});

Deno.test("warm loop: a session that dies mid-reply is replaced, the thread says so, and the reply finishes", async () => {
  await inWorld(async ({ store, made }) => {
    const asked = await store.addMessage("make a.txt say turn");
    assert(await fixed(store, asked.id));
    await store.addToThread(asked.id, "replied", "owner", "again please");
    assert(
      await waitFor(async () => {
        const view = await store.get(asked.id);
        return view.history.some((entry) => entry.text === RECOVERY_WORDS) &&
          view.history.at(-1)?.kind === "noted";
      }),
    );
    assertEquals(made.length, 2);
    assert(sentText(made[1]).includes(RECOVERY_NOTICE));
    assert(sentText(made[1]).includes("coding agent of the Notorious dev loop"));
  }, (index, turn, session, repo) => {
    // The first session dies in the middle of its second turn, as a crashed process does.
    if (index === 0 && turn === 2) return session.say(null);
    void editAndAnswer(repo, turn, session);
  });
});

Deno.test("warm loop: Undo ends the thread's session, and a later reply starts a fresh one", async () => {
  await inWorld(async ({ store, made, repo }) => {
    const asked = await store.addMessage("make a.txt say turn");
    assert(await fixed(store, asked.id));
    const undo = await store.addMessage(UNDO_MESSAGE);
    assert(await waitFor(async () => (await store.get(undo.id)).status === "fixed"));
    assertEquals(made[0]?.killed, 1);
    assertEquals(await Deno.readTextFile(join(repo, "a.txt")), "one\n");
    await store.addToThread(asked.id, "replied", "owner", "try again");
    assert(await waitFor(() => Promise.resolve(made.length === 2)));
    assert(sentText(made[1]).includes("coding agent of the Notorious dev loop"));
  });
});

Deno.test("warm loop: ending the loop ends every session, so no process is left", async () => {
  await inWorld(async ({ store, made }, stop, loop) => {
    const asked = await store.addMessage("make a.txt say turn");
    assert(await fixed(store, asked.id));
    assertEquals(made[0]?.killed, 0);
    stop.abort();
    await loop;
    assertEquals(made[0]?.killed, 1);
  });
});

Deno.test("warm loop: the run writes its timing marks, warm on the follow-up and cold on the first", async () => {
  await inWorld(async ({ store, made }) => {
    const asked = await store.addMessage("make a.txt say turn");
    assert(await fixed(store, asked.id));
    await store.addToThread(asked.id, "replied", "owner", "again");
    assert(await waitFor(() => Promise.resolve((made[0]?.received.length ?? 0) >= 2)));
    const path = join(store.root, "timing.jsonl");
    assert(await waitFor(async () => (await readTimings(path)).length >= 2));
    const [first, second] = await readTimings(path);
    assertEquals([first?.warm, second?.warm], [false, true]);
    const names = (first?.marks ?? []).map(([name]) => name);
    for (const name of ["claimed", "snapshot", "firstLine", "result", "gatesDone", "fixed"]) {
      assert(names.some((marked) => marked === name), `${name} is marked`);
    }
  });
});

async function readTimings(path: string): Promise<TimingRecord[]> {
  const text = await Deno.readTextFile(path).catch((error: unknown) => {
    if (error instanceof Deno.errors.NotFound) return "";
    throw error;
  });
  return text.split("\n").filter((line) => line !== "").map((line) => JSON.parse(line));
}

Deno.test("early checks: they start while the agent is still answering, and their result is used", async () => {
  await inWorld(async ({ store, gateCalls }) => {
    const asked = await store.addMessage("make a.txt say turn");
    assert(await fixed(store, asked.id));
    // One run of the checks, begun before the agent's last word, and no second run after it.
    assertEquals(gateCalls, [["a.txt"]]);
    const view = await store.get(asked.id);
    assert(view.history.some((entry) => entry.text === "Checks: lint passed"));
    const record = await firstTiming(store);
    assertEquals(record?.speculative, true);
  }, (_index, turn, session, repo) => {
    void (async () => {
      session.say(toolUse(`toolu_${turn}`, "Edit", { file_path: "a.txt" }));
      await Deno.writeTextFile(join(repo, "a.txt"), `turn ${turn}\n`);
      session.say(toolResult(`toolu_${turn}`));
      // The agent writes its summary for a while after its last edit.
      await new Promise((done) => setTimeout(done, 700));
      session.say(RESULT);
    })();
  });
});

Deno.test("early checks: a shell command after the edit may change a file, so the checks run again", async () => {
  await inWorld(async ({ store, gateCalls }) => {
    const asked = await store.addMessage("make a.txt say turn");
    assert(await fixed(store, asked.id));
    assertEquals(gateCalls.length, 2);
    const record = await firstTiming(store);
    assertEquals(record?.speculative, false);
  }, (_index, turn, session, repo) => {
    void (async () => {
      session.say(toolUse(`toolu_${turn}`, "Edit", { file_path: "a.txt" }));
      await Deno.writeTextFile(join(repo, "a.txt"), `turn ${turn}\n`);
      session.say(toolResult(`toolu_${turn}`));
      await new Promise((done) => setTimeout(done, 400));
      // A formatter run in the shell: no edit tool names the file, but it may have changed.
      session.say(toolUse("toolu_fmt", "Bash", { command: "deno fmt a.ts" }));
      await new Promise((done) => setTimeout(done, 100));
      session.say(toolResult("toolu_fmt"));
      session.say(RESULT);
    })();
  });
});

Deno.test("early checks: a second edit after the first run makes the early result stale", async () => {
  await inWorld(async ({ store, gateCalls }) => {
    const asked = await store.addMessage("make a.txt say turn");
    assert(await fixed(store, asked.id));
    // The early run after the first edit was not taken, so the checks ran again: at least twice.
    // Whether the second edit's own early run started before the answer was read depends on how
    // busy the machine is (a slow reader sees the second result and the answer together and runs
    // the checks once more), so a third run is as right as the second.
    assert(gateCalls.length >= 2 && gateCalls.length <= 3, String(gateCalls.length));
  }, (_index, turn, session, repo) => {
    void (async () => {
      for (const part of ["a", "b"]) {
        session.say(toolUse(`toolu_${part}`, "Edit", { file_path: "a.txt" }));
        await Deno.writeTextFile(join(repo, "a.txt"), `${part} ${turn}\n`);
        session.say(toolResult(`toolu_${part}`));
        await new Promise((done) => setTimeout(done, 400));
      }
      session.say(RESULT);
    })();
  });
});
