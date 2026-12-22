/**
 * @module
 * Line looks (#516, ADR-0210): each look is declared once and checked, with an id that is a word,
 * a name, a description and fields the style takes; a look's patch sets every field it governs,
 * so a line takes it whatever it showed; a line's style matches a look when those fields read as
 * the look's, its color, width and route left aside; and names from outside find no look.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { Board } from "../module.ts";
import {
  defineLineLook,
  LINE_LOOK_IDS,
  LINE_LOOKS,
  lineLook,
  LineLookError,
  lineLookOf,
  LOOK_FIELDS,
  lookPatch,
} from "../blocks.ts";

const PLAIN = { startCap: "none", endCap: "stealth", stroke: "solid", flow: "none" } as const;

Deno.test("line looks: every look is declared once, in the toolbar's order, the default first", () => {
  assertEquals(LINE_LOOK_IDS, LINE_LOOKS.map((look) => look.id));
  assertEquals(new Set(LINE_LOOK_IDS).size, LINE_LOOK_IDS.length);
  assertEquals(LINE_LOOKS[0]?.id, "arrow");
  for (const look of LINE_LOOKS) assert(Object.isFrozen(look) && Object.isFrozen(look.style));
});

Deno.test("line looks: a patch sets every field a look governs; a line matches by those fields", () => {
  assertEquals(lookPatch("dependency"), {
    startCap: "none",
    endCap: "arrow",
    stroke: "dashed",
    flow: "none",
  });
  assertEquals(Object.keys(lookPatch("arrow") ?? {}).sort(), [...LOOK_FIELDS].sort());
  // A plain line reads as Arrow; its color, width and route do not change its look.
  assertEquals(lineLookOf(undefined)?.id, "arrow");
  assertEquals(lineLookOf({ color: "red", width: 8, shape: "curved" })?.id, "arrow");
  assertEquals(lineLookOf({ stroke: "dashed", endCap: "arrow" })?.id, "dependency");
  assertEquals(lineLookOf({ startCap: "erd_one", endCap: "erd_many" })?.id, "one_to_many");
  assertEquals(lineLookOf({ endCap: "arrow", flow: "forward" })?.id, "data_flow");
  // A mix no look names matches none.
  assertEquals(lineLookOf({ stroke: "dotted", startCap: "diamond" }), null);
});

Deno.test("line looks: a declaration that is no look is refused by name", () => {
  const good = { id: "plan", name: "Plan", description: "A plan line.", style: PLAIN };
  assertEquals(defineLineLook(good).id, "plan");
  assertThrows(() => defineLineLook({ ...good, id: "Plan" }), LineLookError, "no word");
  assertThrows(() => defineLineLook({ ...good, id: "a".repeat(33) }), LineLookError, "no word");
  assertThrows(() => defineLineLook({ ...good, id: "two__words" }), LineLookError, "no word");
  assertThrows(() => defineLineLook({ ...good, name: " " }), LineLookError, "no name");
  assertThrows(() => defineLineLook({ ...good, description: "" }), LineLookError, "description");
  const style = (fields: Readonly<Record<string, string>>) => ({ ...PLAIN, ...fields });
  for (const odd of [{ startCap: "spike" }, { endCap: "__proto__" }]) {
    assertThrows(() => Reflect.apply(defineLineLook, undefined, [{ ...good, style: style(odd) }]));
  }
  assertThrows(() =>
    Reflect.apply(defineLineLook, undefined, [{ ...good, style: style({ stroke: "wavy" }) }])
  );
  assertThrows(() =>
    Reflect.apply(defineLineLook, undefined, [{ ...good, style: style({ flow: "sideways" }) }])
  );
});

Deno.test("hostile: names from outside find no look and give no patch", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of [...PROTOTYPE_WORDS, "", "ARROW", "arrow ", "аrrow", 7, null, {}]) {
      assertEquals(lineLook(word), undefined, String(word));
      assertEquals(lookPatch(word), null, String(word));
    }
  });
});

Deno.test("a look keeps floating ends, bends, route and color, and replaces the flow (#523, #102, #514)", () => {
  const board = Board.create();
  board.addBlock({ id: "a", kind: "note", x: 0, y: 0, w: 200, h: 100, title: "Plan" });
  board.addBlock({ id: "b", kind: "note", x: 400, y: 0, w: 200, h: 100, title: "Book" });
  board.addConnector("ab", "a", "b", "", undefined, {
    fromAnchor: "auto",
    toAnchor: "auto",
    waypoints: [{ x: 300, y: -80 }],
  });
  board.setConnectorStyle("ab", { shape: "curved", color: "red", flow: "forward" });
  board.commit();
  const before = board.connector("ab");
  board.setConnectorStyle("ab", Object.freeze(lookPatch("dependency") ?? {}));
  board.commit();
  const after = board.connector("ab");
  assertEquals(after?.fromAnchor, before?.fromAnchor);
  assertEquals(after?.toAnchor, before?.toAnchor);
  assertEquals(after?.waypoints, before?.waypoints);
  assertEquals(after?.style?.shape, "curved");
  assertEquals(after?.style?.color, "red");
  assertEquals(after?.style?.flow, undefined);
  assertEquals(lineLookOf(after?.style)?.id, "dependency");
  // Data flow puts the animation back, and a second application changes nothing.
  board.setConnectorStyle("ab", Object.freeze(lookPatch("data_flow") ?? {}));
  assertEquals(board.connector("ab")?.style?.flow, "forward");
});
