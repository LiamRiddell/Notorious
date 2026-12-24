/**
 * @module
 * `board.export.files` through the real core and the gateway the app serves its agents with (#3986):
 * an agent is answered the files the person's Export dialog writes, name and text, in every format
 * there is, with each sum worked out on a board nobody has opened; a change it has just made is in
 * them; and an agent limited to some boards is never told of another, in a link, a file's name or a
 * refusal. A person's exports are held to the same results, since both come from one place.
 */
import "#every-plugin-model";
import { STICKY_CORE } from "#sticky-core";
import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { join } from "@std/path";
import {
  eventually,
  expectPrototypeUntouched,
  present,
  PROTOTYPE_WORDS,
  removeWithRetry,
} from "#test-kit";
import { BOARD_EXPORT_FILES_ANSWER } from "@notorious/commands";
import { AgentSession, type McpGateway, type Scope } from "@notorious/mcp-gateway";
import { EXPORT_FORMATS, type ExportFormat } from "@notorious/model";
import { check } from "@notorious/validation";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore } from "../src/appCore.ts";
import { agentRunners, createAgentGateway } from "../src/agents.ts";

const EVERYTHING: Scope = { readOnly: false, boards: "all" };
const NOWHERE = "01JB8Q00000000000000000N0W";

/**
 * What a test gets: the core, the gateway its agents reach, the vault's folder, a folder to export
 * into, and a way to make a board in a project.
 */
interface Opened {
  readonly core: AppCore;
  readonly gateway: McpGateway;
  readonly root: string;
  board(name: string, project: string): Promise<string>;
  project(name: string): Promise<string>;
}

/**
 * A core on `appState` whose vaults go in `root`, and the gateway the app's endpoint serves over it.
 */
async function startCore(root: string, appState: MemoryAppState) {
  const core = await AppCore.start(
    { ...STICKY_CORE, appState, person: "Sam", defaultLocation: root },
    () => newId(),
  );
  const gateway = createAgentGateway({ ...agentRunners(core), registry: core.commands });
  return { core, gateway };
}

/**
 * Runs a test over a core with a vault open; `again` closes the core and starts another on the same
 * vault, on which nobody has opened a board.
 */
async function withVault(
  run: (opened: Opened, again: () => Promise<Opened>) => Promise<void>,
): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-agent-export-" }));
  const appState = new MemoryAppState();
  let now = await startCore(root, appState);
  const opened = (): Opened => ({
    ...now,
    root,
    project: async (name) => present((await now.core.createProject(name, null)).created, name),
    board: async (name, project) =>
      present((await now.core.createBoard(name, project)).board, name),
  });
  // The core of the moment and its gateway, closed together before another starts or the test ends.
  const stop = async () => {
    await now.gateway.closeAll();
    await now.core.close();
  };
  try {
    await now.core.runCommand("app.vault.create", { name: "Trial", location: root });
    await run(opened(), async () => {
      await stop();
      now = await startCore(root, appState);
      await now.core.reopenLast();
      return opened();
    });
  } finally {
    await stop();
    await removeWithRetry(root);
  }
}

/**
 * An agent of `scope`: calls a tool and answers whether it was refused, with what it was told.
 */
function agentOf(gateway: McpGateway, scope: Scope) {
  const start = { id: 1, method: "initialize", params: { clientInfo: { name: "Writer" } } };
  const { session } = gateway.initialize({ scope }, start);
  assert(session instanceof AgentSession);
  gateway.attach(session, () => {});
  let next = 10;
  return async (name: string, args: Record<string, unknown>) => {
    const request = { id: next++, method: "tools/call", params: { name, arguments: args } };
    const response = await gateway.handle(session, { kind: "request", request });
    const result = response !== null && "result" in response ? Object(response.result) : {};
    const text = JSON.stringify(result);
    return {
      refused: Reflect.get(result, "isError") === true || text === "{}",
      content: Reflect.get(result, "structuredContent"),
      text,
    };
  };
}

type Agent = ReturnType<typeof agentOf>;

/**
 * The files `agent` is answered, by name, read through the schema the tool advertises.
 */
async function exported(agent: Agent, args: Record<string, unknown>): Promise<Map<string, string>> {
  const called = await agent("board_export_files", args);
  assertFalse(called.refused, called.text.slice(0, 500));
  const read = check(BOARD_EXPORT_FILES_ANSWER, called.content);
  assert(read.ok, read.ok ? "" : JSON.stringify(read.problem));
  return new Map(read.value.files.map((file) => [file.name, file.text]));
}

/**
 * Writes `commands` to `board` as `agent`.
 */
async function write(agent: Agent, board: string, ...commands: readonly unknown[]): Promise<void> {
  const called = await agent("board_batch", { board, commands });
  assertFalse(called.refused, called.text.slice(0, 500));
}

/**
 * The command that adds a card of `kind` called `id`.
 */
function add(id: string, kind: string, fields: Record<string, unknown> = {}) {
  const block = { id, kind, x: 0, y: 0, w: 300, h: 200, ...fields };
  return { command: "board.block.add", input: { block } };
}

/**
 * The text files under `folder`, at any depth, by name.
 */
async function filesIn(folder: string, inside = ""): Promise<Map<string, string>> {
  const files = new Map<string, string>();
  for await (const entry of Deno.readDir(join(folder, inside))) {
    const name = inside === "" ? entry.name : `${inside}/${entry.name}`;
    if (entry.isDirectory) { for (const each of await filesIn(folder, name)) files.set(...each); }
    else files.set(name, await Deno.readTextFile(join(folder, name)));
  }
  return files;
}

/**
 * The files the person's Export dialog writes, by name, through the command the dialog runs.
 */
async function written(
  { core, root }: Opened,
  command: "app.board.export" | "app.project.export",
  input: Record<string, unknown>,
): Promise<Map<string, string>> {
  const folder = join(root, `out-${newId()}`);
  await Deno.mkdir(folder);
  await core.runCommand(command, { ...input, folder });
  return await filesIn(folder);
}

/**
 * Entries in the order of their names, to compare two lists of files.
 */
const sorted = (files: ReadonlyMap<string, string>) => [...files.entries()].sort();

/**
 * A board with something of each sort an export writes: a frame, sums, a labeled line, a comment and
 * a link to `linked`.
 */
const plan = (linked: string) => [
  add("f1", "frame", { w: 800, h: 500, title: "To do" }),
  add("n1", "note", { x: 20, y: 40, parent: "f1", title: "Costs: June?", text: "rent = 3 * 100" }),
  add("n2", "note", { x: 400, y: 40, parent: "f1", title: "Crew", text: "- [ ] Ask Ana" }),
  add("s1", "sticky", { x: 900, w: 200, text: "fuel = 40 * 3\nfuel + 5" }),
  add("t1", "textBlock", {
    y: 600,
    text: "Red words",
    marks: [{ from: 0, to: 3, mark: "color", value: "#ff0000" }],
  }),
  add("l1", "boardLink", { x: 900, y: 300, target: linked }),
  { command: "board.connector.add", input: { id: "c1", from: "n1", to: "n2", label: "then" } },
];

Deno.test("agent export: every format is the files the person's export writes, name and text", async () => {
  await withVault(async (opened) => {
    const project = await opened.project("Launch");
    const board = await opened.board("Plan: spring?", project);
    const agent = agentOf(opened.gateway, EVERYTHING);
    await write(agent, board, ...plan(await opened.board("Crew list", project)));
    // Each format the export has, from the list the command's input reads.
    for (const format of EXPORT_FORMATS) {
      const answered = await exported(agent, { board, format });
      const person = await written(opened, "app.board.export", { board, format });
      assertEquals(sorted(answered), sorted(person), format);
      assert([...answered.values()].join("").includes("Crew list"), format);
    }
    const choices = [{ blocks: ["f1"] }, { blocks: ["n1", "s1"] }, { blocks: ["t1"] }];
    for (const choice of [...choices, { keepColors: true }]) {
      const asked = { board, format: "markdown", ...choice };
      const person = await written(opened, "app.board.export", asked);
      assertEquals(sorted(await exported(agent, asked)), sorted(person), JSON.stringify(choice));
    }
  });
});

Deno.test("agent export: a change just made is in the files, call after call", async () => {
  await withVault(async (opened) => {
    const board = await opened.board("Plan", await opened.project("Launch"));
    const agent = agentOf(opened.gateway, EVERYTHING);
    for (let round = 0; round < 20; round++) {
      await write(
        agent,
        board,
        add(`k${round}`, "sticky", { text: `word${round} = ${round} + 1` }),
      );
      // Named the moment it was made: a copy of the board that lags has no such block.
      const files = await exported(agent, { board, format: "markdown", blocks: [`k${round}`] });
      assertStringIncludes(
        [...files.values()].join(""),
        `word${round} = ${round} + 1 → ${round + 1}`,
      );
    }
  });
});

Deno.test("agent export: sums are worked out on a board nobody has opened, for the agent and for the person", async () => {
  await withVault(async (first, again) => {
    const project = await first.project("Trips");
    const boards: string[] = [];
    // One id on every board, as a script that makes several boards names its blocks.
    for (const [index, name] of ["One", "Two", "Three"].entries()) {
      const board = await first.board(name, project);
      const text = `fuel = ${index + 1} * 40\nfuel + 5`;
      await write(
        agentOf(first.gateway, EVERYTHING),
        board,
        add("s", "note", { title: "Trip", text }),
      );
      boards.push(board);
    }
    const agents = await again();
    const [one = "", two = ""] = boards;
    const agent = agentOf(agents.gateway, EVERYTHING);
    // Two exports of a board at once: neither takes the other's results.
    const both = await Promise.all(
      [1, 2].map(() => exported(agent, { board: one, format: "markdown" })),
    );
    for (const files of both) {
      assertEquals(files.get("Trip.md"), "# Trip\n\nfuel = 1 * 40 → 40\nfuel + 5 → 45\n");
    }
    const persons = await again();
    const board = await written(persons, "app.board.export", { board: two, format: "markdown" });
    assertEquals(board.get("Trip.md"), "# Trip\n\nfuel = 2 * 40 → 80\nfuel + 5 → 85\n");
    const cold = await again();
    const whole = await written(cold, "app.project.export", { project, format: "markdown" });
    assertEquals(sorted(whole).map(([name, text]) => [name, text.split("→").length - 1]), [
      ["Trips/One/Trip.md", 2],
      ["Trips/Three/Trip.md", 2],
      ["Trips/Two/Trip.md", 2],
    ]);
  });
});

Deno.test("agent export: a sum just changed is exported with the results of the text it has now", async () => {
  await withVault(async (opened) => {
    const { core } = opened;
    const board = await opened.board("Plan", await opened.project("Launch"));
    // The person has the board open, and its results are worked out.
    assert(
      (await core.run(board, [add("n1", "note", { title: "Costs", text: "2 * 3" })], null)).ok,
    );
    await eventually(
      async () => (await core.openBoard(board)).results.length === 1,
      "the first sum",
    );
    for (let round = 1; round <= 5; round++) {
      const typed = { command: "board.text.insert", input: { id: "n1", at: 0, text: "1 + " } };
      const ran = await core.run(board, [typed], null);
      assert(ran.ok, JSON.stringify(ran));
      await eventually(
        async () =>
          (await core.openBoard(board)).blocks[0]?.text.startsWith("1 + ".repeat(round)) === true,
        "the core's copy of the change",
      );
      const files = await written(opened, "app.board.export", { board, format: "markdown" });
      assertStringIncludes(files.get("Costs.md") ?? "", `2 * 3 → ${6 + round}`);
    }
  });
});

Deno.test("agent export: with Solve off the text is exported as it was written", async () => {
  await withVault(async (opened) => {
    const board = await opened.board("Plan", await opened.project("Launch"));
    const agent = agentOf(opened.gateway, EVERYTHING);
    await write(agent, board, add("n1", "note", { title: "Costs", text: "2 * 3" }));
    await opened.core.runCommand("app.plugin.set", { name: "solve", value: "off" });
    const files = await exported(agent, { board, format: "markdown" });
    assertEquals(files.get("Costs.md"), "# Costs\n\n2 * 3\n");
  });
});

Deno.test("agent export: an agent limited to a board is never told of another, in any format or refusal", async () => {
  await withVault(async (opened) => {
    const board = await opened.board("Open plan", await opened.project("Launch"));
    const merger = await opened.project("Merger with Umbra");
    const secret = await opened.board("Umbra buyout figures", merger);
    const gone = await opened.board("Umbra leavers", merger);
    const writer = agentOf(opened.gateway, EVERYTHING);
    await write(writer, secret, add("x1", "note", { title: "Price", text: "Umbra 40 million" }));
    await write(
      writer,
      board,
      add("n1", "note", { title: "Boat", text: "Buy rope" }),
      add("l1", "boardLink", { y: 300, target: secret }),
      add("l2", "boardLink", { y: 600, target: gone }),
    );
    const tree = await opened.core.runCommand("vault.entry.rename", {
      entry: merger,
      name: "Merger with Umbra",
    });
    const entries: unknown = Reflect.get(tree, "entries");
    const removed = (Array.isArray(entries) ? entries : []).find((entry) =>
      entry.documentId === gone
    );
    await opened.core.remove(present(removed?.id, "the removed board"), null);
    const agent = agentOf(opened.gateway, { readOnly: true, boards: [board] });
    const secretWords = /umbra|merger|buyout|leavers|price|million/i;
    for (const format of EXPORT_FORMATS) {
      const whole = await agent("board_export_files", { board, format });
      assertFalse(whole.refused, whole.text);
      assertFalse(secretWords.test(whole.text), `${format}: ${whole.text.slice(0, 2_000)}`);
      assertStringIncludes(whole.text, "This board is not available to you", format);
      // A board that is there, one in Recently deleted and one that never was are refused alike.
      const refusals = await Promise.all([secret, gone, NOWHERE].map(async (other) => {
        const refused = await agent("board_export_files", { board: other, format });
        assert(refused.refused);
        return refused.text.replaceAll(other, "");
      }));
      assertEquals(new Set(refusals).size, 1, refusals.join("\n"));
    }
    // A chat with no board open may use none, and is refused this one as it is any other.
    const boardless = agentOf(opened.gateway, { readOnly: true, boards: [] });
    const refused = await boardless("board_export_files", { board, format: "csv" });
    assert(refused.refused);
    assertStringIncludes(refused.text, "not_allowed");
    // The person, and an agent of the whole vault, are told as before.
    assertStringIncludes(
      (await writer("board_export_files", { board, format: "csv" })).text,
      "Umbra",
    );
  });
});

Deno.test("agent export: an agent that may only read, and hostile input, change nothing and crash nothing", async () => {
  await expectPrototypeUntouched(async () => {
    await withVault(async (opened) => {
      const board = await opened.board("Plan", await opened.project("Launch"));
      await write(agentOf(opened.gateway, EVERYTHING), board, add("n1", "note", { text: "Boat" }));
      const reader = agentOf(opened.gateway, { readOnly: true, boards: "all" });
      const format: ExportFormat = "markdown";
      assertEquals((await exported(reader, { board, format })).size, 1);
      // What is wrong with each call, by the code its refusal carries.
      const refused: readonly (readonly [Record<string, unknown>, string])[] = [
        [{ format }, "invalid"],
        [{ board }, "invalid"],
        [{ board, format: "html" }, "invalid"],
        [{ board: "../../etc", format }, "invalid"],
        [{ board, format, folder: "C:/Windows" }, "invalid"],
        [{ board, format, blocks: ["n1", "n1"] }, "invalid"],
        [{ board, format: "canvas", blocks: ["n1"] }, "invalid"],
        [{ board, format, blocks: ["ghost"] }, "missing"],
        [{ board: NOWHERE, format }, "no_board"],
        ...PROTOTYPE_WORDS.map((word) => [{ board, format, blocks: [word] }, "missing"] as const),
      ];
      for (const [args, code] of refused) {
        const called = await reader("board_export_files", args);
        assert(called.refused, JSON.stringify(args));
        assertEquals(Reflect.get(Object(called.content), "code"), code, JSON.stringify(args));
      }
      assertEquals((await opened.core.openBoard(board)).blocks.length, 1);
    });
  });
});
