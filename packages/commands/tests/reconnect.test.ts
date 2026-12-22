/**
 * @module
 * Removing a block without breaking the flow through it (#502): `planReconnect` joining each
 * block feeding the removed one to each block it fed, drawn as the connector that arrived, a pair
 * already joined left alone, a block not joined to itself, free ends, loops and blocks the same
 * removal takes joining nothing, and the cap refused by name; then `board.block.remove` with
 * reconnect on a real board, with contents, and its schema. Hostile: prototype words as ids and
 * a block fed by and feeding hundreds.
 */
import "#sticky-kind";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { Board, type Connector } from "@notorious/model";
import type { BoardOperation } from "@notorious/protocol";
import {
  boardReconnectSource,
  CommandError,
  createRegistry,
  InputError,
  MAX_RECONNECTED,
  planReconnect,
  type ReconnectSource,
} from "../module.ts";

/**
 * A connector from one end to another, attached `auto`, with no label or style.
 */
function line(id: string, from: Connector["from"], to: Connector["to"]): Connector {
  return { id, from, to, label: "", z: "", fromAnchor: "auto", toAnchor: "auto" };
}

/**
 * A source over plain connectors.
 */
function source(connectors: readonly Connector[]): ReconnectSource {
  return {
    connectorsTouching: (id) =>
      connectors.filter((connector) => connector.from === id || connector.to === id),
    hasConnector: (id) => connectors.some((connector) => connector.id === id),
  };
}

/**
 * The pairs the new connectors join, as "from>to", in order.
 */
function pairs(operations: readonly BoardOperation[]): string[] {
  return operations.flatMap((operation) =>
    operation.action === "connect" ? [`${String(operation.from)}>${String(operation.to)}`] : []
  );
}

Deno.test("reconnect: each block feeding the removed one joins each block it fed", () => {
  const connectors = [line("c1", "a", "x"), line("c2", "b", "x"), line("c3", "x", "y")];
  assertEquals(pairs(planReconnect(source(connectors), "x", new Set(["x"]))), ["a>y", "b>y"]);
  // Nothing feeds it, or it feeds nothing: nothing to keep.
  assertEquals(planReconnect(source([line("c1", "x", "y")]), "x", new Set(["x"])), []);
  assertEquals(planReconnect(source([line("c1", "a", "x")]), "x", new Set(["x"])), []);
  assertEquals(planReconnect(source([]), "nowhere", new Set(["nowhere"])), []);
});

Deno.test("reconnect: the new connector is drawn as the one that arrived, ending as the one that left", () => {
  const arrived: Connector = {
    ...line("c1", "a", "x"),
    label: "yes",
    fromAnchor: "right",
    toAnchor: "left",
    style: { endCap: "arrow", stroke: "dashed", color: "blue" },
  };
  const left: Connector = { ...line("c2", "x", "y"), fromAnchor: "bottom", toAnchor: "top" };
  const [made, ...rest] = planReconnect(source([arrived, left]), "x", new Set(["x"]));
  assertEquals(rest, []);
  assert(made?.action === "connect");
  const { id, ...fields } = made;
  assert(/^c[a-z0-9]{12}$/.test(id), id);
  assertEquals(fields, {
    action: "connect",
    from: "a",
    to: "y",
    label: "yes",
    fromAnchor: "right",
    toAnchor: "top",
    style: { endCap: "arrow", stroke: "dashed", color: "blue" },
  });
});

Deno.test("reconnect: a pair already joined, a block joined to itself and loops add nothing", () => {
  // a already runs to y; b feeds x and x feeds b back, so a joins b but b never itself; x loops.
  const connectors = [
    line("c1", "a", "x"),
    line("c2", "x", "y"),
    line("c3", "a", "y"),
    line("c4", "b", "x"),
    line("c5", "x", "b"),
    line("c6", "x", "x"),
  ];
  assertEquals(pairs(planReconnect(source(connectors), "x", new Set(["x"]))), ["a>b", "b>y"]);
});

Deno.test("reconnect: free ends and blocks the removal takes join nothing", () => {
  const connectors = [
    line("c1", { x: 0, y: 0 }, "x"),
    line("c2", "x", { x: 500, y: 0 }),
    line("c3", "inside", "x"),
    line("c4", "x", "y"),
  ];
  assertEquals(planReconnect(source(connectors), "x", new Set(["x", "inside"])), []);
  assertEquals(pairs(planReconnect(source(connectors), "x", new Set(["x"]))), ["inside>y"]);
});

Deno.test("reconnect: two connectors between the same blocks count once", () => {
  const connectors = [line("c1", "a", "x"), line("c2", "a", "x"), line("c3", "x", "y")];
  assertEquals(pairs(planReconnect(source(connectors), "x", new Set(["x"]))), ["a>y"]);
});

Deno.test("reconnect: more than the cap is refused by name, and the cap itself is kept", () => {
  // 40 feeders and 25 fed make exactly 1,000; one more feeder makes 1,025.
  const feeders = Array.from({ length: 40 }, (_, at) => line(`in${at}`, `a${at}`, "x"));
  const fed = Array.from({ length: 25 }, (_, at) => line(`out${at}`, "x", `b${at}`));
  const atCap = planReconnect(source([...feeders, ...fed]), "x", new Set(["x"]));
  assertEquals(atCap.length, MAX_RECONNECTED);
  const ids = atCap.flatMap((operation) => operation.action === "connect" ? [operation.id] : []);
  assertEquals(new Set(ids).size, MAX_RECONNECTED);
  const over = [...feeders, line("in40", "a40", "x"), ...fed];
  const error = assertThrows(
    () => planReconnect(source(over), "x", new Set(["x"])),
    CommandError,
  );
  assertEquals(error.reason, "invalid");
  assert(error.message.includes("1025"), error.message);
});

Deno.test("reconnect: hostile: prototype words as block ids", async () => {
  await expectPrototypeUntouched(() => {
    const connectors = PROTOTYPE_WORDS.map((word, at) => line(`in${at}`, word, "x"));
    const plan = planReconnect(
      source([...connectors, line("out", "x", "constructor")]),
      "x",
      new Set(["x"]),
    );
    // Every word but constructor itself feeds x, which fed constructor.
    assertEquals(
      pairs(plan),
      PROTOTYPE_WORDS.filter((word) => word !== "constructor").map((word) => `${word}>constructor`),
    );
  });
});

/**
 * A board a, b and x feeding y through x, x inside frame f with a sticky k.
 */
function flowBoard(): Board {
  const board = Board.create();
  board.addBlock({ id: "f", kind: "frame", x: 0, y: 0, w: 800, h: 400 });
  for (const [id, x] of [["a", -500], ["b", -500], ["y", 1200]] as const) {
    board.addBlock({ id, kind: "sticky", x, y: id === "b" ? 300 : 0, w: 200, h: 200 });
  }
  board.addBlock({ id: "x", kind: "sticky", x: 50, y: 50, w: 200, h: 200, parent: "f" });
  board.addBlock({ id: "k", kind: "sticky", x: 400, y: 50, w: 200, h: 200, parent: "f" });
  board.addConnector("c1", "a", "x", "go");
  board.addConnector("c2", "b", "f");
  board.addConnector("c3", "x", "y");
  board.addConnector("c4", "k", "y");
  board.commit();
  return board;
}

Deno.test("reconnect: board.block.remove with reconnect joins around the block, as one change", () => {
  const board = flowBoard();
  const remove = createRegistry().edit("board.block.remove");
  assert(remove !== undefined);
  const plan = remove.plan(
    remove.input.read({ id: "x", reconnect: true }, "input"),
    board,
    { board: "01JB8Q00000000000000000BRD" },
  );
  assertEquals(pairs(plan), ["a>y"]);
  assertEquals(plan.at(-1), { action: "remove", id: "x" });
  // Without reconnect the removal is as it always was.
  const plain = remove.plan(remove.input.read({ id: "x" }, "input"), board, {
    board: "01JB8Q00000000000000000BRD",
  });
  assertEquals(plain, [{ action: "remove", id: "x" }]);
});

Deno.test("reconnect: a frame removed with its contents joins only what the removal keeps", () => {
  const board = flowBoard();
  const plan = planReconnect(boardReconnectSource(board), "f", new Set(["f", "x", "k"]));
  // b fed the frame, which fed nothing itself: its children's connectors go with them.
  assertEquals(plan, []);
  const remove = createRegistry().edit("board.block.remove");
  assert(remove !== undefined);
  const input = remove.input.read({ id: "f", contents: true, reconnect: true }, "input");
  const operations = remove.plan(input, board, { board: "01JB8Q00000000000000000BRD" });
  assertEquals(pairs(operations), []);
});

Deno.test("reconnect: the schema takes reconnect as true or false only", () => {
  const remove = createRegistry().edit("board.block.remove");
  assert(remove !== undefined);
  assertEquals(remove.input.read({ id: "x", reconnect: false }, "input"), {
    id: "x",
    reconnect: false,
  });
  for (const reconnect of ["true", 1, null, "__proto__"]) {
    assertThrows(() => remove.input.read({ id: "x", reconnect }, "input"), InputError);
  }
});
