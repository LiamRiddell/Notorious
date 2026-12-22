/**
 * @module
 * Selection commands inside a Code Mode run (security review M2). A selection command that brings
 * people to the agent or takes part in the board's vote reaches other people at once, outside the
 * run's one change, so a run refuses it `not_allowed` whatever happens to the run: in a preview,
 * in a run that throws and in one that is committed. Nothing is sent to the board for it. The same
 * commands still work outside a run, and a plain selection move (the agent's own presence, no
 * board data) is not held back. Hostile: look-alike names and prototype words refused as missing.
 */
import "#every-plugin-model";
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import {
  createPluginRegistry,
  number,
  object,
  optional,
  type SelectionCommand,
} from "@notorious/commands";
import { PluginHost } from "@notorious/plugins";
import { CollaborationServer } from "@notorious/collaboration-server";
import { Board } from "@notorious/model";
import { AgentSession, CodeModeRunner, McpGateway, type Scope } from "@notorious/mcp-gateway";
import { IsolateLoader } from "@notorious/mcp-code-mode";
import { inProcessPair, type Transport } from "@notorious/protocol";

const BOARD = "01JB8Q00000000000000000SK1";
const WRITER: Scope = { readOnly: false, boards: "all" };

/**
 * A selection command of the dot vote (`votes: true`), which does nothing when it is selected.
 */
function voteCommand(name: string): SelectionCommand {
  return {
    kind: "selection",
    name,
    title: "Vote",
    description: "Takes part in the board's dot vote.",
    effect: "read",
    votes: true,
    input: object({ votes: optional(number({ min: 1, max: 10, whole: true })) }),
    select: (_input, _source, current) => ({ selection: current, dropped: [], note: null }),
  };
}

const VOTE_STAND_INS = [voteCommand("board.vote.start"), voteCommand("board.vote.end")];

/**
 * Whether `value` is a plain object.
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * A server with one board, and a gateway whose connections record the type of every message they
 * send to it, so a test sees what a run really sent.
 */
function setUp() {
  const server = new CollaborationServer();
  const board = Board.create();
  board.addBlock({ id: "a", kind: "note", x: 0, y: 0, w: 320, h: 120, text: "hello" });
  board.commit();
  server.openBoard(BOARD, board);
  const sent: string[] = [];
  // The dot vote's two commands, as stand-ins that take part in the vote as the plugin's do: a
  // core package never imports a plugin package.
  const registry = createPluginRegistry(new PluginHost({ everyPluginOn: true }));
  registry.register(...VOTE_STAND_INS);
  const gateway = new McpGateway({
    registry,
    boards: { list: () => [{ id: BOARD, name: "Plan" }] },
    // Each connection is a pair into the server; the agent's end notes every message's type.
    connect: () => {
      const [serverEnd, clientEnd] = inProcessPair();
      server.connect(serverEnd);
      const transport: Transport = {
        send: (message) => {
          if (isRecord(message) && typeof message["type"] === "string") sent.push(message["type"]);
          clientEnd.send(message);
        },
        onMessage: (handler) => clientEnd.onMessage(handler),
        onClose: (handler) => clientEnd.onClose(handler),
        close: () => clientEnd.close(),
      };
      return transport;
    },
    codeMode: new CodeModeRunner(() => new IsolateLoader({ spare: false })),
  });
  const start = { id: 1, method: "initialize", params: { clientInfo: { name: "Rae" } } };
  const made = gateway.initialize(
    { scope: WRITER, mcpMode: "code", agent: "0123456789abcdef" },
    start,
  );
  assert(made.session instanceof AgentSession);
  gateway.attach(made.session, () => {});
  const session = made.session;
  let id = 10;
  const run = async (script: string, preview = false) => {
    const args = preview ? { script, preview } : { script };
    const params = { name: "notorious_run", arguments: args };
    const response = await gateway.handle(session, {
      kind: "request",
      request: { id: id++, method: "tools/call", params },
    });
    assert(response !== null && "result" in response, JSON.stringify(response));
    const result = response.result;
    const content = isRecord(result) ? result["structuredContent"] : undefined;
    return isRecord(content) ? content : {};
  };
  const close = async () => {
    await gateway.closeAll();
    server.close();
  };
  return { run, sent, close };
}

/**
 * The script's `notorious.board(...)` call of `name` with `input`, caught so the run reports it.
 */
function attempt(name: string, input = "{}"): string {
  return `try {
  await notorious.board("${BOARD}").${name}(${input});
  return "reached";
} catch (error) {
  const failure = error as { code: string; message: string }; return failure.code + ": " + failure.message;
}`;
}

const SUMMON = attempt("presence.summon");
const VOTE_START = attempt("vote.start", "{ votes: 3 }");
const VOTE_END = attempt("vote.end");

/**
 * Asserts a run answered that its call was refused `not_allowed` by the transaction.
 */
function assertRefused(answer: Record<string, unknown>): void {
  const returned = answer["returned"];
  assert(
    typeof returned === "string" && returned.startsWith("not_allowed: ") &&
      returned.includes("reaches other people"),
    JSON.stringify(answer),
  );
}

Deno.test("run select: summoning people and voting are refused inside a run, whatever becomes of it", async () => {
  const { run, sent, close } = setUp();
  try {
    for (const script of [SUMMON, VOTE_START, VOTE_END]) {
      // Committed, previewed, and a run that throws after the call: each refuses it.
      const committed = await run(script);
      assertRefused(committed);
      const previewed = await run(script, true);
      assertRefused(previewed);
      const thrown = await run(
        `${script.replaceAll("return ", "void ")}\nthrow new Error("stop");`,
      );
      assertEquals(thrown["ok"], false);
    }
    assertEquals(sent.filter((type) => type === "select"), [], "no select reached the board");
  } finally {
    await close();
  }
});

Deno.test("run select: a plain selection move is not held back, and a name that is not a command is missing", async () => {
  const { run, sent, close } = setUp();
  try {
    const moved = await run(attempt("selection.set", '{ ids: ["a"] }'));
    assertEquals(moved["returned"], "reached", JSON.stringify(moved));
    assert(sent.includes("select"));
    for (
      const word of [
        "presence.summon.x",
        ...PROTOTYPE_WORDS.map((each) => `presence.${each}`),
      ]
    ) {
      const missing = await run(attempt(word));
      assert(missing["returned"] !== "reached", word);
    }
  } finally {
    await close();
  }
});
