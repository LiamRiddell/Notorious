/**
 * @module
 * The chat outside a board (agent chat step 7, docs/features/agent-chat.md sections 2.2 and 8): the
 * chips of Home, a project and Settings, what a send carries from them, and the way a send reaches the
 * core when no board's host is there. Hostile and real paths: a project removed while its chat is
 * open, a pin of another vault's project, ids and names of a hostile shape, no way to the core, and a
 * core that refuses.
 */
import "#plugin-words";
import { assert, assertEquals, assertFalse } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { AGENT_RUN_INPUT } from "@notorious/commands";
import { type AppCommandPort, BridgeError, useAppStore } from "@notorious/app/plugin";
import { check } from "@notorious/validation";
import { AGENT_ANSWER } from "@notorious/protocol";
import { deriveContext, openProject } from "../src/chatContext.ts";
import {
  addContext,
  INITIAL_CONTEXT,
  pinLive,
  removeChip,
  unpin,
} from "../src/chatContextState.ts";
import { routeCommands, type SendDeps, startSend } from "../src/chatSend.ts";
import { ChatStore } from "../src/chatStore.ts";
import { readContextInput } from "../src/chatContextSource.ts";
import { input, KNOWN } from "./contextFixtures.ts";

const TRIPS = { id: "1@1", name: "Trips" };

/**
 * The window's context on Home: with a project, or with none (the vault's home), or Settings.
 */
function home(project: { id: string; name: string } | null | undefined) {
  const base = input(null);
  return project === undefined ? base : { ...base, project };
}

Deno.test("a project's home has the project and vault chips, and sends the project and no board", () => {
  const derived = deriveContext(home(TRIPS), INITIAL_CONTEXT, KNOWN);
  assertEquals(derived.chips.map((chip) => chip.kind), ["project", "vault"]);
  assertEquals(derived.chips.map((chip) => chip.warning), [false, false]);
  assertEquals(derived.send.board, null);
  assertEquals(derived.send.ids, []);
  assertEquals(derived.send.project, TRIPS);
  assertEquals(derived.send.vault?.name, "My vault");
});

Deno.test("the vault's home and Settings have the vault chip alone and send no project", () => {
  for (const given of [home(null), home(undefined)]) {
    const derived = deriveContext(given, INITIAL_CONTEXT, KNOWN);
    assertEquals(derived.chips.map((chip) => chip.kind), ["vault"]);
    assertEquals(derived.send.project, null);
    assertEquals(derived.send.board, null);
  }
});

Deno.test("openProject reads the board's project on a board and Home's project off one", () => {
  assertEquals(openProject({ board: null, project: TRIPS }), TRIPS);
  assertEquals(openProject({ board: null }), null);
  const board = {
    id: "B",
    name: "Plan",
    blocks: [],
    selection: [],
    project: { id: "2@2", name: "Own" },
  };
  assertEquals(openProject({ board, project: TRIPS }), { id: "2@2", name: "Own" });
});

Deno.test("the project chip on Home can be removed, brought back and pinned, and a pin survives the project going", () => {
  const given = home(TRIPS);
  const removed = removeChip(INITIAL_CONTEXT, "project");
  assert(removed.ok);
  assertEquals(deriveContext(given, removed.state, KNOWN).send.project, null);
  const back = addContext(removed.state, { kind: "project" }, given, [], KNOWN);
  assert(back.ok, JSON.stringify(back));
  assertEquals(deriveContext(given, back.state, KNOWN).send.project, TRIPS);
  const pinned = pinLive(INITIAL_CONTEXT, "project", given, KNOWN);
  assert(pinned.ok, JSON.stringify(pinned));
  assertEquals(pinned.state.pinned[0]?.kind, "project");
  // The project is removed while its chat is open: Home selects another, and the pin keeps its name
  // and sends nothing it cannot name; nothing throws.
  const after = deriveContext(home(null), pinned.state, KNOWN);
  assert(after.chips.some((chip) => chip.kind === "project" && chip.pinned));
  assertEquals(after.send.board, null);
  const gone = unpin(pinned.state, "pin-1");
  assert(gone.ok);
});

Deno.test("a pin of a project in another vault reads as not in this vault and sends nothing", () => {
  const given = home(TRIPS);
  const pinned = pinLive(INITIAL_CONTEXT, "project", given, KNOWN);
  assert(pinned.ok);
  const other = {
    ...given,
    vault: { id: "01JB8Q0000000000000000OTHR", name: "Other" },
  };
  const derived = deriveContext(other, pinned.state, KNOWN);
  const chip = derived.chips.find((each) => each.pinned);
  assertEquals(chip?.warning, true);
  assertEquals(chip?.label, { tag: "otherVault" });
});

Deno.test("hostile: prototype names and a wall of text as the project's name or id never reach a prototype or break the chips", () => {
  for (const word of [...PROTOTYPE_WORDS, "x".repeat(100_000)]) {
    const derived = deriveContext(home({ id: word, name: word }), INITIAL_CONTEXT, KNOWN);
    assertEquals(derived.chips.length, 2);
    assertEquals(Object.getPrototypeOf(derived.send), Object.prototype);
  }
});

Deno.test("a send from a project's home carries the project and no board, in the shape the command reads", async () => {
  const chat = new ChatStore();
  const asked: Array<Readonly<Record<string, unknown>>> = [];
  const deps: SendDeps = {
    model: () => ({ id: "01JB8Q00000000000000000MD1", name: "Sam" }),
    context: () => deriveContext(home(TRIPS), INITIAL_CONTEXT, KNOWN),
    commands: () => ({
      command: (_name, given, answer) => {
        asked.push(given);
        const read = check(answer, {
          answer: { ok: true, text: "Done.", thread: "T1", code: null },
        });
        return read.ok
          ? Promise.resolve(read.value)
          : Promise.reject(new BridgeError("unreadable"));
      },
    }),
  };
  const started = startSend(chat, deps, "What is in Trips?");
  assert(started.ok);
  await started.done;
  const sent = asked[0] ?? {};
  assertFalse("board" in sent);
  assertEquals(sent["project"], TRIPS);
  assertEquals(sent["ids"], []);
  // What the page sends is what the registered command's schema reads.
  const read = check(AGENT_RUN_INPUT, sent);
  assert(read.ok, JSON.stringify(read));
  assertEquals(chat.snapshot().session.lines.at(-1)?.kind, "agent");
  assert(check(AGENT_ANSWER, { answer: { ok: true, text: "x", thread: null, code: null } }).ok);
});

Deno.test("a send on the vault's home carries neither a board nor a project", async () => {
  const chat = new ChatStore();
  const asked: Array<Readonly<Record<string, unknown>>> = [];
  const deps: SendDeps = {
    model: () => ({ id: "01JB8Q00000000000000000MD1", name: "Sam" }),
    context: () => deriveContext(home(null), INITIAL_CONTEXT, KNOWN),
    commands: () => ({
      command: (_name, given, answer) => {
        asked.push(given);
        const read = check(answer, {
          answer: { ok: true, text: "Done.", thread: null, code: null },
        });
        return read.ok
          ? Promise.resolve(read.value)
          : Promise.reject(new BridgeError("unreadable"));
      },
    }),
  };
  const started = startSend(chat, deps, "Hello");
  assert(started.ok);
  await started.done;
  assertFalse("board" in (asked[0] ?? {}));
  assertFalse("project" in (asked[0] ?? {}));
});

Deno.test("routeCommands: a board's host first, else the window's port, else none", async () => {
  const seen: string[] = [];
  const port: AppCommandPort = {
    run: () => Promise.resolve(),
    ask: (command, _input, answer) => {
      seen.push(command);
      const read = check(answer, { answer: { ok: true, text: "Hi", thread: null, code: null } });
      return read.ok ? Promise.resolve(read.value) : Promise.reject(new BridgeError("unreadable"));
    },
  };
  assertEquals(routeCommands(null, null), null);
  assertEquals(routeCommands({ call: undefined }, null), null);
  const viaPort = routeCommands(null, port);
  assert(viaPort !== null);
  const answered = await viaPort.command("app.agent.run", {}, AGENT_ANSWER);
  assertEquals(answered.answer.text, "Hi");
  assertEquals(seen, ["app.agent.run"]);
  // A host that can carry the command is used, and the port is left alone.
  const calls: string[] = [];
  const viaHost = routeCommands({
    call: (method) => {
      calls.push(method);
      return Promise.resolve({ answer: { ok: true, text: "H", thread: null, code: null } });
    },
  }, port);
  assert(viaHost !== null);
  assertEquals((await viaHost.command("app.agent.run", {}, AGENT_ANSWER)).answer.text, "H");
  assertEquals(calls, ["command.run"]);
  assertEquals(seen.length, 1);
});

Deno.test("a core that refuses, or cannot be reached, ends the turn with the chat's own line on a screen with no board", async () => {
  for (
    const failure of [
      new BridgeError("refused"),
      new BridgeError("gone", undefined, { cause: "no answer" }),
    ]
  ) {
    const chat = new ChatStore();
    const deps: SendDeps = {
      model: () => ({ id: "01JB8Q00000000000000000MD1", name: "Sam" }),
      context: () => deriveContext(home(TRIPS), INITIAL_CONTEXT, KNOWN),
      commands: () => ({ command: () => Promise.reject(failure) }),
    };
    const started = startSend(chat, deps, "Hello");
    assert(started.ok);
    await started.done;
    assertEquals(chat.snapshot().session.turn, null, "the chat is free to send again");
    assertEquals(chat.snapshot().session.lines.length, 2);
  }
});

Deno.test("fault: a port that throws before it returns a promise ends the turn with the chat's own line", async () => {
  const chat = new ChatStore();
  const throwing: AppCommandPort = {
    run: () => Promise.resolve(),
    ask: () => {
      throw new BridgeError("the page lost its core", undefined, { cause: "closed" });
    },
  };
  const deps: SendDeps = {
    model: () => ({ id: "01JB8Q00000000000000000MD1", name: "Sam" }),
    context: () => deriveContext(home(null), INITIAL_CONTEXT, KNOWN),
    commands: () => routeCommands(null, throwing),
  };
  const started = startSend(chat, deps, "Hello");
  assert(started.ok);
  await started.done;
  assertEquals(chat.snapshot().session.turn, null);
  const last = chat.snapshot().session.lines.at(-1);
  assertEquals(last?.kind, "system", "the chat's own calm line");
});

Deno.test("Settings open while the store still holds the board: no board's host is registered, so the context is the vault alone", () => {
  // The app shows Settings in place of the board screen, so the board's part is closed and its host
  // gone from the chat's boards, though the store still names the board.
  const entry = {
    id: "2@1",
    kind: "board" as const,
    name: "Plan",
    parent: "1@1",
    index: 0,
    documentId: "B",
  };
  useAppStore.setState({
    app: {
      vault: { id: "V1", name: "Trip", path: "C:/Vaults/Trip", recentBoards: [] },
      entries: [{
        id: "1@1",
        kind: "project",
        name: "Trips",
        parent: null,
        index: 0,
        documentId: null,
      }, entry],
      recent: [],
      defaultLocation: "C:/Vaults",
      person: "Sam",
      preferences: { launch: "last", theme: "system", language: "auto" },
      agentEndpoint: null,
      version: "0.3.0",
    },
    board: entry,
    settings: "agents",
  });
  try {
    const read = readContextInput();
    assertEquals(read.board, null);
    assertEquals(read.project ?? null, null, "Settings is never sent, so no project either");
    const derived = deriveContext(read, INITIAL_CONTEXT, KNOWN);
    assertEquals(derived.chips.map((chip) => chip.kind), ["vault"]);
    assertEquals(derived.send.board, null);
  } finally {
    useAppStore.setState({ app: null, board: null, settings: null });
  }
});

Deno.test("routeCommands: a window port that can follow a topic lets a chat outside a board stream; one that cannot asks and shows the reply whole", () => {
  const ask: AppCommandPort["ask"] = () => Promise.reject(new BridgeError("unused"));
  const followed: string[] = [];
  const following: AppCommandPort = {
    run: () => Promise.resolve(),
    ask,
    follow: (topic) => {
      followed.push(topic);
      return Promise.resolve(() => {});
    },
  };
  const route = routeCommands(null, following);
  assert(route?.follow !== undefined);
  void route.follow("run/abcdefgh", () => {});
  assertEquals(followed, ["run/abcdefgh"]);
  const plain = routeCommands(null, { run: () => Promise.resolve(), ask });
  assertEquals(plain?.follow, undefined);
});
