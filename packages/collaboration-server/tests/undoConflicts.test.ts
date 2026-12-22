/**
 * @module
 * Undo never throws away what someone else did since (#475), through the board actor with two
 * people and an agent. Text: an undo of typing deletes only the undoer's own characters after
 * others typed in front of them or inside them, and an undo of a deletion puts the text back
 * where it now belongs. Fields: an undo leaves a field someone else changed since as they set
 * it, undoes the rest of the change, and is refused with `conflict` when nothing is left. Redo
 * follows the same rules, a writer's own changes undo and redo as before, an edit session's
 * typing merged across someone else's still undoes as one, and every replica agrees.
 */
import "#sticky-kind";
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, present, PROTOTYPE_WORDS } from "#test-kit";
import { Board } from "@notorious/model";
import type { BoardOperation, CommandCall } from "@notorious/protocol";
import {
  BATCH_MS,
  CollaborationClient,
  CollaborationServer,
  EDITING_IDLE_MS,
  inProcessPair,
} from "../module.ts";
import { settle, SimulatedClock } from "./simulatedClock.ts";

const BOARD = "01JB8Q00000000000000000RDX";

/**
 * A server with one board, the people Ana and Cy and an agent subscribed, and on the board a
 * note b holding `text` and stickies x and y, added by Ana, whose editing locks have ended.
 */
async function setup(text = "hello", ids: readonly [string, string, string] = ["b", "x", "y"]) {
  const clock = new SimulatedClock();
  const server = new CollaborationServer({ clock });
  const actor = server.openBoard(BOARD, Board.create());
  const clients: CollaborationClient[] = [];
  const replicas: Board[] = [];
  for (const [kind, name] of [["person", "Ana"], ["person", "Cy"], ["agent", "Agent"]] as const) {
    const [serverEnd, clientEnd] = inProcessPair();
    server.connect(serverEnd);
    const client = new CollaborationClient(clientEnd);
    const hello = client.hello({ kind, name });
    await settle();
    await hello;
    const subscribed = client.subscribe(BOARD);
    await settle();
    replicas.push(await subscribed);
    clients.push(client);
  }
  const send = async <T>(request: Promise<T>): Promise<T> => {
    await settle();
    clock.advance(BATCH_MS);
    await settle();
    const reply = await request;
    // Each writer's editing locks end, so the next writer may change the same block.
    clock.advance(EDITING_IDLE_MS + 1);
    await settle();
    return reply;
  };
  const ana = present(clients[0], "Ana");
  const cy = present(clients[1], "Cy");
  const agent = present(clients[2], "agent");
  const [note, first, second] = ids;
  await send(ana.command(BOARD, [
    { action: "add", block: block(note, "note", 0, text) },
    { action: "add", block: block(first, "sticky", 1_000) },
    { action: "add", block: block(second, "sticky", 2_000) },
  ]));
  const textOf = (id = note) => actor.board.block(id)?.text;
  const placeOf = (id: string) => actor.board.placeOf(id);
  // Every replica reads the same blocks as the actor.
  const agree = async () => {
    await send(Promise.resolve());
    for (const replica of replicas) assertEquals(replica.blocks(), actor.board.blocks());
  };
  return { actor, ana, cy, agent, send, textOf, placeOf, agree };
}

/**
 * A block specification of a kind at x 0 and a given y, holding `text`.
 */
function block(id: string, kind: "note" | "sticky", y: number, text = "") {
  return { id, kind, x: 0, y, w: 200, h: 200, title: "", text, collapsed: false };
}

/**
 * An insertion into a block's text.
 */
function insert(id: string, at: number, text: string): BoardOperation {
  return { action: "insert", id, at, text };
}

Deno.test("undo conflicts: the issue's case, undoing typing after someone typed in front", async () => {
  const { ana, cy, send, textOf, agree } = await setup("hello");
  await send(ana.command(BOARD, [insert("b", 5, " world")]));
  await send(cy.command(BOARD, [insert("b", 0, "NOTE: ")]));
  assertEquals(textOf(), "NOTE: hello world");
  const undone = await send(ana.history(BOARD, "undo"));
  assertEquals(undone.type, "done");
  assertEquals(textOf(), "NOTE: hello", "Ana's text goes, Cy's stays");
  await send(ana.history(BOARD, "redo"));
  assertEquals(textOf(), "NOTE: hello world");
  await send(cy.history(BOARD, "undo"));
  assertEquals(textOf(), "hello world", "Cy's undo moves past Ana's redo too");
  await agree();
});

Deno.test("undo conflicts: text someone typed inside the range an undo deletes is kept", async () => {
  const { ana, agent, send, textOf, agree } = await setup("hello");
  await send(ana.command(BOARD, [insert("b", 5, " big world")]));
  await send(agent.command(BOARD, [insert("b", 9, "!")]));
  assertEquals(textOf(), "hello big! world");
  await send(ana.history(BOARD, "undo"));
  assertEquals(textOf(), "hello!");
  // Redo puts each piece back where it now belongs, around Cy's "!".
  await send(ana.history(BOARD, "redo"));
  assertEquals(textOf(), "hello big! world");
  await agree();
});

Deno.test("undo conflicts: undoing a deletion after someone typed in front puts it back in place", async () => {
  const { ana, cy, send, textOf, agree } = await setup("hello world");
  await send(ana.command(BOARD, [{ action: "delete", id: "b", at: 5, length: 6 }]));
  await send(cy.command(BOARD, [insert("b", 0, "NOTE: ")]));
  assertEquals(textOf(), "NOTE: hello");
  await send(ana.history(BOARD, "undo"));
  assertEquals(textOf(), "NOTE: hello world");
  await agree();
});

Deno.test("undo conflicts: undoing typing whose text someone deleted since changes nothing", async () => {
  const { ana, cy, send, textOf } = await setup("hello");
  await send(ana.command(BOARD, [insert("b", 5, " world")]));
  await send(cy.command(BOARD, [{ action: "delete", id: "b", at: 3, length: 8 }]));
  assertEquals(textOf(), "hel");
  const refused = await send(ana.history(BOARD, "undo"));
  assert(refused.type === "refused");
  assertEquals(refused.code, "conflict");
  assertEquals(textOf(), "hel");
  assertEquals(refused.history, { undo: 1, redo: 0 }, "the step is dropped; adding is left");
});

Deno.test("undo conflicts: a move someone changed since stays theirs, and is refused alone", async () => {
  const { ana, cy, send, placeOf, agree } = await setup();
  await send(ana.command(BOARD, [{ action: "move", id: "x", x: 10, y: 10 }]));
  await send(cy.command(BOARD, [{ action: "move", id: "x", x: 50, y: 50 }]));
  const refused = await send(ana.history(BOARD, "undo"));
  assert(refused.type === "refused");
  assertEquals(refused.code, "conflict");
  assertEquals(refused.message, "can't undo: Cy changed it since", "the refusal names Cy");
  assertEquals(placeOf("x"), { x: 50, y: 50 });
  // The step is dropped, so Ana's undo reaches the change before it.
  const before = await send(ana.history(BOARD, "undo"));
  assertEquals(before.type, "done");
  await agree();
});

Deno.test("undo conflicts: an undo sets back what nobody changed and leaves what they did", async () => {
  const { ana, cy, send, placeOf, agree } = await setup();
  await send(ana.command(BOARD, [
    { action: "move", id: "x", x: 10, y: 10 },
    { action: "move", id: "y", x: 20, y: 20 },
  ]));
  await send(cy.command(BOARD, [{ action: "move", id: "x", x: 50, y: 50 }]));
  const undone = await send(ana.history(BOARD, "undo"));
  assertEquals(undone.type, "done");
  assertEquals(placeOf("x"), { x: 50, y: 50 });
  assertEquals(placeOf("y"), { x: 0, y: 2_000 });
  // Redo makes again only what the undo took back.
  await send(ana.history(BOARD, "redo"));
  assertEquals(placeOf("x"), { x: 50, y: 50 });
  assertEquals(placeOf("y"), { x: 20, y: 20 });
  await agree();
});

Deno.test("undo conflicts: a field moved away and back by someone else is still undone", async () => {
  const { ana, cy, send, placeOf } = await setup();
  await send(ana.command(BOARD, [{ action: "move", id: "x", x: 10, y: 10 }]));
  await send(cy.command(BOARD, [{ action: "move", id: "x", x: 50, y: 50 }]));
  await send(cy.command(BOARD, [{ action: "move", id: "x", x: 10, y: 10 }]));
  assertEquals((await send(ana.history(BOARD, "undo"))).type, "done");
  assertEquals(placeOf("x"), { x: 0, y: 1_000 });
});

Deno.test("undo conflicts: a redo whose field someone changed since is refused too", async () => {
  const { ana, cy, send, placeOf } = await setup();
  await send(ana.command(BOARD, [{ action: "move", id: "x", x: 10, y: 10 }]));
  await send(ana.history(BOARD, "undo"));
  await send(cy.command(BOARD, [{ action: "move", id: "x", x: 70, y: 70 }]));
  const refused = await send(ana.history(BOARD, "redo"));
  assert(refused.type === "refused");
  assertEquals(refused.code, "conflict");
  assertEquals(placeOf("x"), { x: 70, y: 70 });
});

Deno.test("undo conflicts: a style someone changed since keeps their field and undoes the rest", async () => {
  const { actor, ana, cy, send } = await setup();
  const style = (patch: Record<string, unknown>): CommandCall => ({
    command: "board.block.style",
    input: { ids: ["x"], patch },
  });
  await send(ana.run(BOARD, [style({ fill: "light_green", fontSize: 32 })]));
  await send(cy.run(BOARD, [style({ fill: "light_pink" })]));
  await send(ana.history(BOARD, "undo"));
  assertEquals(actor.board.styleBefore("x", ["fill", "fontSize"]), {
    fill: "light_pink",
    fontSize: null,
  });
});

Deno.test("undo conflicts: a writer's own changes undo and redo in any order, as before", async () => {
  const { ana, send, textOf, placeOf } = await setup("");
  await send(ana.command(BOARD, [insert("b", 0, "abc")]));
  await send(ana.command(BOARD, [insert("b", 1, "Z")]));
  await send(ana.command(BOARD, [{ action: "move", id: "x", x: 5, y: 5 }]));
  await send(ana.command(BOARD, [{ action: "move", id: "x", x: 9, y: 9 }]));
  for (let step = 0; step < 4; step++) await send(ana.history(BOARD, "undo"));
  assertEquals([textOf(), placeOf("x")], ["", { x: 0, y: 1_000 }]);
  await send(ana.history(BOARD, "redo"));
  await send(ana.history(BOARD, "redo"));
  assertEquals(textOf(), "aZbc");
  await send(ana.history(BOARD, "undo"));
  assertEquals(textOf(), "abc");
  for (let step = 0; step < 3; step++) await send(ana.history(BOARD, "redo"));
  assertEquals([textOf(), placeOf("x")], ["aZbc", { x: 9, y: 9 }]);
});

Deno.test("undo conflicts: an edit session's typing across someone else's still undoes as one", async () => {
  const { ana, cy, send, textOf, agree } = await setup("");
  const typing = (at: number, text: string): CommandCall => ({
    command: "board.text.insert",
    input: { id: "b", at, text },
  });
  await send(ana.run(BOARD, [typing(0, "ab")], null, "e-1"));
  await send(cy.command(BOARD, [insert("b", 0, "X")]));
  await send(ana.run(BOARD, [typing(3, "cd")], null, "e-1"));
  assertEquals(textOf(), "Xabcd");
  const undone = await send(ana.history(BOARD, "undo"));
  assert(undone.type === "done");
  assertEquals(
    undone.history,
    { undo: 1, redo: 1, redoLabel: "Insert text" },
    "the session is one step",
  );
  assertEquals(textOf(), "X");
  await send(ana.history(BOARD, "redo"));
  assertEquals(textOf(), "Xabcd");
  await agree();
});

Deno.test("undo conflicts: an undo of a block someone removed since is refused as before", async () => {
  const { ana, cy, send } = await setup();
  await send(ana.command(BOARD, [{ action: "move", id: "x", x: 10, y: 10 }]));
  await send(cy.command(BOARD, [{ action: "remove", id: "x" }]));
  const refused = await send(ana.history(BOARD, "undo"));
  assert(refused.type === "refused");
  assertEquals(refused.code, "missing");
});

Deno.test("undo conflicts: hostile: block ids naming inherited properties conflict as any id", async () => {
  await expectPrototypeUntouched(async () => {
    for (const word of PROTOTYPE_WORDS.filter((each) => /^[A-Za-z0-9_-]{1,64}$/.test(each))) {
      const { ana, cy, send, placeOf, textOf } = await setup("hello", [`n${word}`, word, "y"]);
      await send(ana.command(BOARD, [{ action: "move", id: word, x: 10, y: 10 }]));
      await send(cy.command(BOARD, [{ action: "move", id: word, x: 50, y: 50 }]));
      const refused = await send(ana.history(BOARD, "undo"));
      assertEquals(refused.type === "refused" ? refused.code : refused.type, "conflict", word);
      assertEquals(placeOf(word), { x: 50, y: 50 });
      await send(ana.command(BOARD, [insert(`n${word}`, 5, " world")]));
      await send(cy.command(BOARD, [insert(`n${word}`, 0, "<b>")]));
      await send(ana.history(BOARD, "undo"));
      assertEquals(textOf(`n${word}`), "<b>hello", word);
    }
  });
});

/**
 * A seeded generator of whole numbers below a bound.
 */
function seeded(seed: number): (below: number) => number {
  let state = seed;
  return (below) => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return state % below;
  };
}

Deno.test("undo conflicts: sweep: one writer's typing, undo and redo always step back exactly", async () => {
  for (let seed = 1; seed <= 12; seed++) {
    const random = seeded(seed);
    const { ana, send, textOf } = await setup("");
    // What the text read before each change still undoable, and after each one undone.
    const undo: string[] = [];
    const redo: string[] = [];
    for (let step = 0; step < 30; step++) {
      const text = textOf() ?? "";
      const choice = random(4);
      if (choice === 0 && undo.length > 0) {
        await send(ana.history(BOARD, "undo"));
        redo.push(text);
        assertEquals(textOf(), undo.pop(), `seed ${seed}, step ${step}: undo`);
      } else if (choice === 1 && redo.length > 0) {
        await send(ana.history(BOARD, "redo"));
        undo.push(text);
        assertEquals(textOf(), redo.pop(), `seed ${seed}, step ${step}: redo`);
      } else {
        const at = random(text.length + 1);
        const edit: BoardOperation = random(3) === 0 && at < text.length
          ? { action: "delete", id: "b", at, length: 1 + random(text.length - at) }
          : insert("b", at, "abcdefgh".slice(random(8)));
        await send(ana.command(BOARD, [edit]));
        undo.push(text);
        redo.length = 0;
      }
    }
  }
});
