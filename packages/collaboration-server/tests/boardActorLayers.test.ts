/**
 * @module
 *
 * The layered BoardActor (ADR-0623): the chain holds the layers in order, no layer after the state holds a `#`
 * member (a private method or field of a later layer is not installed while the state's constructor runs,
 * so a constructor that reaches one throws), and the class is made by its final layer.
 */
import { assertEquals } from "@std/assert";
import { Board } from "@notorious/model";
import { BoardActor } from "../src/boardActor.ts";

/**
 * The layers after the state layers, as files under `packages/collaboration-server/src`.
 */
const METHOD_LAYERS = [
  "boardActor.ts",
  "actorChanges.ts",
];

Deno.test("BoardActor layers: the chain runs from the final class down to the state, in order", () => {
  const names: string[] = [];
  for (
    let layer = BoardActor.prototype;
    layer !== Object.prototype;
    layer = Object.getPrototypeOf(layer)
  ) {
    names.push(layer.constructor.name);
  }
  assertEquals(names, [
    "BoardActor",
    "BoardActorChanges",
    "BoardActorState",
  ]);
});

Deno.test("BoardActor layers: no layer after the state holds a # member", async () => {
  const member = /(?:this\.#|^[ \t]+(?:async[ \t]+|get[ \t]+|set[ \t]+)*\*?#)[A-Za-z_$]/gm;
  for (const file of METHOD_LAYERS) {
    const text = await Deno.readTextFile(new URL(`../src/${file}`, import.meta.url));
    const code = text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    assertEquals(code.match(member) ?? [], [], `${file} holds a # member`);
  }
});

Deno.test("BoardActor layers: a made actor answers from every layer", () => {
  const board = Board.create();
  const actor = new BoardActor("board", board, {});
  // The state layer's constructor ran: the actor starts empty.
  assertEquals(actor.size, 0);
  // The changes layer: a member leaves no lock behind, and the sequence starts at zero.
  assertEquals(actor.seq, 0);
  // The final layer: no locks are held and none is read back.
  assertEquals(actor.locks(), []);
  actor.close();
});
