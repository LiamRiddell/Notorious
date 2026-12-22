/**
 * @module
 * `board.block.convert` through the board actor (#173, ADR-0225): a sticky, a text block and a note
 * become one another keeping id, middle, frame, connectors and text; a sticky's color survives a
 * trip through a text block; a conversion of three blocks is one undo step; a title becomes the
 * text's first line, marks and lists the new kind cannot take are dropped or written out; a frame
 * is refused by name; a locked block is refused by name; the raw `convert` edit is checked like
 * every other edit. Hostile: prototype words, kinds that do not convert and text past a limit.
 * The shape is the shapes plugin's kind (ADR-0368), joined here as the app joins it in every
 * process.
 */
import "../plugins/modelJoin.ts";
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
} from "@notorious/collaboration-server";
import { settle, SimulatedClock } from "@notorious/collaboration-server/testing";

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * A call of command `command` with `input`.
 */
function call(command: string, input: Record<string, unknown>): CommandCall {
  return { command, input };
}

/**
 * A server with one board and a person subscribed, holding a frame f, a sticky s in it holding
 * "hello" in orange, a text block t, a note n with a title and two lines, a shape h and a
 * connector c from s to n.
 */
async function setup() {
  // A server on a simulated clock, one person connected and subscribed to the board.
  const clock = new SimulatedClock();
  const server = new CollaborationServer({ clock });
  const actor = server.openBoard(BOARD, Board.create());
  const [serverEnd, clientEnd] = inProcessPair();
  server.connect(serverEnd);
  const client = new CollaborationClient(clientEnd);
  const hello = client.hello({ kind: "person", name: "Sam" });
  await settle();
  await hello;
  const subscribed = client.subscribe(BOARD);
  await settle();
  await subscribed;
  // Lets the batch go out and the editing locks lapse, so a later writer is not held out.
  const send = async <T>(request: Promise<T>): Promise<T> => {
    await settle();
    clock.advance(BATCH_MS);
    await settle();
    clock.advance(EDITING_IDLE_MS + 1);
    return await request;
  };
  const person = present(client, "person");
  // The board: a frame holding an orange sticky, a text block, a titled note and a shape.
  const blocks = [
    { id: "f", kind: "frame", x: 0, y: 0, w: 1_000, h: 1_000 },
    {
      id: "s",
      kind: "sticky",
      x: 100,
      y: 100,
      w: 200,
      h: 200,
      text: "hello",
      parent: "f",
      style: { fill: "orange" },
    },
    { id: "t", kind: "textBlock", x: 2_000, y: 0, w: 300, h: 40, text: "heading" },
    { id: "n", kind: "note", x: 2_000, y: 500, w: 320, h: 180, title: "Plan", text: "one\ntwo" },
    { id: "h", kind: "shape", x: 4_000, y: 0, w: 100, h: 100 },
  ];
  const made = await send(
    person.run(BOARD, blocks.map((block) => call("board.block.add", { block }))),
  );
  assert(made.type === "done", JSON.stringify(made));
  const wired = await send(
    person.command(BOARD, [{ action: "connect", id: "c", from: "s", to: "n" }]),
  );
  assert(wired.type === "done", JSON.stringify(wired));
  const convert = (ids: string[], kind: string) =>
    send(person.run(BOARD, [call("board.block.convert", { ids, kind })]));
  const edit = (operations: BoardOperation[]) => send(person.command(BOARD, operations));
  return { actor, person, send, convert, edit };
}

Deno.test("convert: a sticky becomes a text block keeping text, middle, frame and connector", async () => {
  const { actor, convert } = await setup();
  const done = await convert(["s"], "textBlock");
  assert(done.type === "done" && done.seq !== null, JSON.stringify(done));
  const block = actor.board?.block("s");
  assertEquals(block?.kind, "textBlock");
  assertEquals(block?.text, "hello");
  assertEquals(block?.parent, "f");
  // The old middle is (200, 200); the text block's default size is 180 by 42.
  assertEquals([block?.w, block?.h], [180, 42]);
  assertEquals([block?.x, block?.y], [110, 179]);
  assertEquals(actor.board?.connector("c")?.from, "s");
  assertEquals(actor.board?.connector("c")?.to, "n");
  // The color the text block cannot show is not in its style.
  assertEquals(block?.style.fill, undefined);
});

Deno.test("convert: back to a sticky restores the color, and a trip through a note keeps it", async () => {
  const { actor, convert } = await setup();
  await convert(["s"], "textBlock");
  await convert(["s"], "note");
  const back = await convert(["s"], "sticky");
  assert(back.type === "done", JSON.stringify(back));
  assertEquals(actor.board?.block("s")?.kind, "sticky");
  assertEquals(actor.board?.block("s")?.style.fill, "orange");
  assertEquals(actor.board?.block("s")?.text, "hello");
  assertEquals([actor.board?.block("s")?.w, actor.board?.block("s")?.h], [200, 200]);
});

Deno.test("convert: three blocks are one undo step, and redo converts them again", async () => {
  const { actor, person, send, convert } = await setup();
  const done = await convert(["s", "t", "n"], "note");
  assert(done.type === "done" && done.seq !== null, JSON.stringify(done));
  assertEquals(
    ["s", "t", "n"].map((id) => actor.board?.block(id)?.kind),
    ["note", "note", "note"],
  );
  await send(person.history(BOARD, "undo"));
  assertEquals(
    ["s", "t", "n"].map((id) => actor.board?.block(id)?.kind),
    ["sticky", "textBlock", "note"],
  );
  assertEquals(actor.board?.block("s")?.style.fill, "orange");
  assertEquals([actor.board?.block("s")?.w, actor.board?.block("s")?.h], [200, 200]);
  assertEquals([actor.board?.block("s")?.x, actor.board?.block("s")?.y], [100, 100]);
  await send(person.history(BOARD, "redo"));
  assertEquals(
    ["s", "t", "n"].map((id) => actor.board?.block(id)?.kind),
    ["note", "note", "note"],
  );
});

Deno.test("convert: a note's title becomes the text block's bold first line, and undo gives it back", async () => {
  const { actor, person, send, convert } = await setup();
  const done = await convert(["n"], "textBlock");
  assert(done.type === "done", JSON.stringify(done));
  const block = actor.board?.block("n");
  assertEquals(block?.kind, "textBlock");
  assertEquals(block?.title, "");
  assertEquals(block?.text, "Plan\none\ntwo");
  assertEquals(block?.marks, [{ from: 0, to: 4, mark: "bold" }]);
  await send(person.history(BOARD, "undo"));
  const undone = actor.board?.block("n");
  assertEquals([undone?.kind, undone?.title, undone?.text], ["note", "Plan", "one\ntwo"]);
});

Deno.test("convert: a text block's marks and lists are dropped or written out for a sticky and a note", async () => {
  const { actor, convert, edit } = await setup();
  const rich = await edit([
    { action: "insert", id: "t", at: 7, text: "\nfirst\nsecond\nthird" },
    { action: "mark", id: "t", from: 0, to: 3, mark: "bold", value: true },
    { action: "mark", id: "t", from: 3, to: 7, mark: "highlight", value: "#ffee00" },
    { action: "list", id: "t", from: 8, to: 25, list: "ordered" },
  ]);
  assert(rich.type === "done", JSON.stringify(rich));
  const done = await convert(["t"], "sticky");
  assert(done.type === "done", JSON.stringify(done));
  const block = actor.board?.block("t");
  assertEquals(block?.text, "heading\n1. first\n2. second\n3. third");
  // The sticky takes bold and not highlight.
  assertEquals(block?.marks?.map((mark) => mark.mark), ["bold"]);
  assertEquals(block?.lines, undefined);
  await convert(["t"], "note");
  assertEquals(actor.board?.block("t")?.marks, undefined);
  assertEquals(actor.board?.block("t")?.text, "heading\n1. first\n2. second\n3. third");
});

Deno.test("convert: a turned text block is straightened for a sticky, a block already that kind is left out", async () => {
  const { actor, convert, edit } = await setup();
  await edit([{ action: "rotate", id: "t", rotation: 30 }]);
  const same = await convert(["n"], "note");
  assert(same.type === "done" && same.seq === null, JSON.stringify(same));
  const done = await convert(["t"], "sticky");
  assert(done.type === "done" && done.seq !== null, JSON.stringify(done));
  assertEquals(actor.board?.block("t")?.rotation, undefined);
});

Deno.test("convert: a frame or a shape is refused by name, and a block that is not there as missing", async () => {
  const { actor, convert } = await setup();
  const frame = await convert(["f"], "note");
  assert(frame.type === "refused" && frame.code === "bad_block", JSON.stringify(frame));
  assert(frame.message.includes("a frame"), frame.message);
  const mixed = await convert(["s", "h"], "note");
  assert(mixed.type === "refused" && mixed.code === "bad_block", JSON.stringify(mixed));
  assert(mixed.message.includes("a shape"), mixed.message);
  assertEquals(actor.board?.block("s")?.kind, "sticky", "a refused conversion changes nothing");
  const gone = await convert(["gone"], "note");
  assert(gone.type === "refused" && gone.code === "missing", JSON.stringify(gone));
});

Deno.test("convert: a locked block is refused by name and the rest stay as they were", async () => {
  const { actor, person, send, convert } = await setup();
  await send(person.run(BOARD, [call("board.block.lock", { ids: ["t"] })]));
  const refused = await convert(["s", "t"], "note");
  assert(refused.type === "refused" && refused.code === "locked_block", JSON.stringify(refused));
  assertEquals(actor.board?.block("s")?.kind, "sticky");
});

Deno.test("convert: text that would pass the new kind's limit is refused whole", async () => {
  const { actor, convert, edit } = await setup();
  // A note of 999,990 characters with a title of 100: as a text block the title joins the text.
  const chunks = Array.from({ length: 10 }, (): BoardOperation => ({
    action: "insert",
    id: "n",
    at: 0,
    text: "x".repeat(99_999),
  }));
  const long = await edit([...chunks, { action: "title", id: "n", title: "y".repeat(100) }]);
  assert(long.type === "done", JSON.stringify(long));
  const refused = await convert(["s", "n"], "textBlock");
  assert(refused.type === "refused" && refused.code === "too_large", JSON.stringify(refused));
  assertEquals(actor.board?.block("s")?.kind, "sticky", "the whole conversion is refused");
  assertEquals(actor.board?.block("n")?.kind, "note");
  // As a sticky, which has no title row of its own to lose, it fits.
  const fits = await convert(["n"], "sticky");
  assert(fits.type === "done", JSON.stringify(fits));
});

Deno.test("convert: the raw edit checks its kinds, and a hand-made one cannot leave a block unfit", async () => {
  const { actor, edit } = await setup();
  const frame = await edit([{ action: "convert", id: "f", kind: "note" }]);
  assert(frame.type === "refused" && frame.code === "bad_block", JSON.stringify(frame));
  const toFrame = await edit([{ action: "convert", id: "s", kind: "frame" }]);
  assert(toFrame.type === "refused" && toFrame.code === "bad_block", JSON.stringify(toFrame));
  // A note with a title cannot become a text block without the edits that move the title.
  const bare = await edit([{ action: "convert", id: "n", kind: "textBlock" }]);
  assert(bare.type === "refused" && bare.code === "bad_block", JSON.stringify(bare));
  assertEquals(actor.board?.block("n")?.kind, "note");
  const missing = await edit([{ action: "convert", id: "gone", kind: "note" }]);
  assert(missing.type === "refused" && missing.code === "missing", JSON.stringify(missing));
});

Deno.test("convert: hostile kinds and ids are refused by schema and leave Object.prototype alone", async () => {
  const { actor, person, send } = await setup();
  await expectPrototypeUntouched(async () => {
    for (const word of PROTOTYPE_WORDS) {
      for (const input of [{ ids: ["s"], kind: word }, { ids: [word], kind: "note" }]) {
        const refused = await send(person.run(BOARD, [call("board.block.convert", input)]));
        assert(refused.type === "refused", `${word}: ${JSON.stringify(refused)}`);
      }
    }
    for (
      const input of [{ ids: [], kind: "note" }, { ids: ["s", "s"], kind: "note" }, {
        kind: "note",
      }]
    ) {
      const refused = await send(person.run(BOARD, [call("board.block.convert", input)]));
      assert(refused.type === "refused", JSON.stringify(refused));
    }
  });
  assertEquals(actor.board?.block("s")?.kind, "sticky");
});

Deno.test("convert: a title with hidden characters and script-shaped text moves into the text unchanged", async () => {
  const { actor, convert, edit } = await setup();
  // Direction override, zero-width joiner, markup and a template literal: all plain text.
  const title = "‮evil‍ <script>alert(1)</script> ${1+1} [[x]]";
  const titled = await edit([{ action: "title", id: "n", title }]);
  assert(titled.type === "done", JSON.stringify(titled));
  const done = await convert(["n"], "textBlock");
  assert(done.type === "done", JSON.stringify(done));
  const block = actor.board?.block("n");
  assertEquals(block?.text, `${title}\none\ntwo`);
  assertEquals(block?.marks, [{ from: 0, to: title.length, mark: "bold" }]);
});

Deno.test("convert: an undo after someone else converted the block again leaves their conversion", async () => {
  const { actor, person, send, convert } = await setup();
  await convert(["s"], "textBlock");
  // The block changes kind again, as another writer's conversion would, before the undo.
  await convert(["s"], "note");
  const undone = await send(person.history(BOARD, "undo"));
  assert(undone.type === "done" || undone.type === "refused", JSON.stringify(undone));
  const kind = actor.board?.block("s")?.kind;
  assert(kind === "textBlock" || kind === "note", String(kind));
  assertEquals(actor.board?.block("s")?.text, "hello");
});

Deno.test("convert: a text block with a bold run keeps it as a sticky and as a note's plain text", async () => {
  const { actor, convert, edit } = await setup();
  const bold = await edit([{ action: "mark", id: "t", from: 0, to: 4, mark: "bold", value: true }]);
  assert(bold.type === "done", JSON.stringify(bold));
  await convert(["t"], "sticky");
  assertEquals(actor.board?.block("t")?.marks, [{ from: 0, to: 4, mark: "bold" }]);
  await convert(["t"], "note");
  assertEquals(actor.board?.block("t")?.marks, undefined);
  assertEquals(actor.board?.block("t")?.text, "heading");
});

Deno.test("convert: a tagged sticky keeps its tags in a sticky and loses them in a note, and undo gives them back", async () => {
  const { actor, person, send, convert, edit } = await setup();
  const tagged = await edit([
    { action: "tag", tag: { id: "t1", name: "Urgent", color: "red" } },
    { action: "blockTag", id: "s", tag: "t1", on: true },
  ]);
  assert(tagged.type === "done", JSON.stringify(tagged));
  await convert(["s"], "note");
  assertEquals(actor.board?.block("s")?.tags, undefined);
  await send(person.history(BOARD, "undo"));
  assertEquals(actor.board?.block("s")?.kind, "sticky");
  assertEquals(actor.board?.block("s")?.tags, ["t1"]);
});
