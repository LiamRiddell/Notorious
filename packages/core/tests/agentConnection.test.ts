/**
 * @module
 * The transport an agent's connection is given: an edit of a board that can't be written is
 * refused before it leaves, an edit marks the board worked on, an agent's grants and link never
 * reach the server, and closing from either end lets the board go.
 */
import { assertEquals } from "@std/assert";
import type { Transport } from "@notorious/protocol";
import { type AgentConnectionParts, agentTransport } from "../src/agentConnection.ts";
import { MAX_REACHED_ASSETS } from "../src/agentReach.ts";
import { ownField } from "@notorious/validation";

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * A server end that keeps what it is sent, and a way to close it from the server's side.
 */
function serverEnd() {
  const sent: unknown[] = [];
  const closers: (() => void)[] = [];
  const transport: Transport = {
    send: (message) => sent.push(message),
    onMessage: () => {},
    onClose: (handler) => closers.push(handler),
    close: () => {},
  };
  return { sent, transport, closeFromServer: () => closers.forEach((close) => close()) };
}

/**
 * Parts that refuse edits of `refused`, and count what was worked on and how often it left.
 */
function parts(refused: string | null) {
  const worked: string[] = [];
  let left = 0;
  const given: AgentConnectionParts = {
    reach: {
      board: BOARD,
      scope: undefined,
      vault: { boardList: () => [], thread: { assetRequest: () => Promise.resolve(null) } },
      search: { placesOf: () => Promise.resolve([]) },
      host: {
        use: () => () => {},
        open: () => Promise.resolve(),
        connect: () => serverEnd().transport,
        person: () => "Sam",
        own: () => {},
      },
    },
    refusal: (board) => board === refused ? { type: "refused", code: "not_allowed" } : null,
    worked: (board) => worked.push(board),
    leave: () => left++,
  };
  return { given, worked, left: () => left };
}

Deno.test("agent connection: an edit of a board that can't be written is answered here and never sent", () => {
  const server = serverEnd();
  const { given, worked } = parts(BOARD);
  const transport = agentTransport(server.transport, given);
  const answers: unknown[] = [];
  transport.onMessage((message) => answers.push(message));
  transport.send({ type: "run", id: 1, board: BOARD, commands: [] });
  assertEquals(server.sent, []);
  assertEquals(answers, [{ type: "refused", code: "not_allowed" }]);
  assertEquals(worked, []);
});

Deno.test("agent connection: an edit marks the board worked on and goes on without the agent's grants or link", () => {
  const server = serverEnd();
  const { given, worked } = parts(null);
  const transport = agentTransport(server.transport, given);
  transport.send({
    type: "run",
    id: 1,
    board: BOARD,
    commands: [],
    grants: [{ asset: "01JB8Q6Z3V4K5M6N7P8Q9R0S1A", type: "dataset" }],
    link: { group: "0".repeat(32), deps: [] },
  });
  assertEquals(server.sent, [{ type: "run", id: 1, board: BOARD, commands: [] }]);
  assertEquals(worked, [BOARD]);
  // A message that edits nothing goes on as it is and marks nothing.
  transport.send({ type: "presence", id: 2 });
  assertEquals(server.sent.length, 2);
  assertEquals(worked, [BOARD]);
});

Deno.test("agent connection: a run naming more assets than a run may is answered here with the limit, and never sent", async () => {
  const server = serverEnd();
  const { given, worked } = parts(null);
  const transport = agentTransport(server.transport, given);
  const answers: unknown[] = [];
  transport.onMessage((message) => answers.push(message));
  const place = (at: number) => ({
    command: "board.image.add",
    input: { image: { asset: `01JB8Q6Z3V4K5M6N7P8Q9R${String(at).padStart(4, "0")}.png` } },
  });
  const commands = Array.from({ length: MAX_REACHED_ASSETS + 1 }, (_, at) => place(at));
  transport.send({ type: "run", id: 7, board: BOARD, commands });
  assertEquals(server.sent, []);
  assertEquals(worked, []);
  assertEquals(answers.length, 1);
  assertEquals(ownField(answers[0], "type"), "refused");
  assertEquals(ownField(answers[0], "code"), "too_large");
  assertEquals(ownField(answers[0], "id"), 7);
  assertEquals(String(ownField(answers[0], "message")).includes("more than one call"), true);
  // At the limit it goes on, and an id that is no number is answered as none.
  transport.send({ type: "run", id: 8, board: BOARD, commands: commands.slice(1) });
  // A run that points waits for its grants, which the core looks up first.
  await new Promise((resolve) => setTimeout(resolve, 0));
  assertEquals(server.sent.length, 1);
  transport.send({ type: "run", id: "x", board: BOARD, commands });
  assertEquals(ownField(answers[1], "id"), null);
  assertEquals(server.sent.length, 1);
});

Deno.test("agent connection: a hello that says grouped goes on without it, so an agent never has its link taken (ADR-0505)", () => {
  const server = serverEnd();
  const transport = agentTransport(server.transport, parts(null).given);
  const writer = { kind: "agent", name: "Sam" };
  transport.send({ type: "hello", id: 1, protocol: 66, writer, grouped: true });
  // Said again after the first, or as anything but true, it is dropped the same.
  transport.send({ type: "hello", id: 2, protocol: 66, writer, grouped: "true" });
  assertEquals(server.sent, [
    { type: "hello", id: 1, protocol: 66, writer },
    { type: "hello", id: 2, protocol: 66, writer },
  ]);
});

Deno.test("agent connection: closing from the agent's end or the server's lets the board go", () => {
  const server = serverEnd();
  const { given, left } = parts(null);
  const transport = agentTransport(server.transport, given);
  let told = 0;
  transport.onClose(() => told++);
  server.closeFromServer();
  assertEquals([left(), told], [1, 1]);
  transport.close();
  assertEquals(left(), 2);
});
