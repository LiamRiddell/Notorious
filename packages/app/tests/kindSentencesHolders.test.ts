/**
 * @module
 * What a screen reader hears of frames, groups, drawings and images (#1888): the kind's noun, then
 * its name, then its counts, then where it stands and its state, in every state; what a change to a
 * count says; and hostile names, which read as plain text and are cut.
 */
import "#every-plugin-page";
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import type { SceneBlock } from "@notorious/canvas";
import { MAX_STROKE_POINTS, NO_STYLE } from "@notorious/model/blocks";
import { countedChange, MIRROR_NAME, mirrorOf } from "../src/boardMirror.ts";

/**
 * A block with its defaults, its kind and the fields a test sets.
 */
function block(fields: Partial<SceneBlock> & Pick<SceneBlock, "id" | "kind">): SceneBlock {
  return {
    x: 0,
    y: 0,
    w: 200,
    h: 100,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: fields.id,
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
    ...fields,
  };
}

/**
 * What the mirror makes of `subject`, selected alone among `others`.
 */
function entryOf(subject: SceneBlock, others: readonly SceneBlock[] = []) {
  const entry = mirrorOf([subject, ...others], [subject.id]).entries.find((one) =>
    one.id === subject.id
  );
  return { name: entry?.name ?? "", description: entry?.description ?? "" };
}

const BIDI = String.fromCharCode(0x202e);
const ZERO_WIDTH = String.fromCharCode(0x200b);

/**
 * `count` blocks held by the block `parent`.
 */
function held(parent: string, count: number): SceneBlock[] {
  return Array.from(
    { length: count },
    (_, at) => block({ id: `${parent}${at}`, kind: "sticky", parent }),
  );
}

Deno.test("frame and group: noun, name, then how many blocks they hold", () => {
  for (const [kind, noun] of [["frame", "Frame"], ["group", "Group"]] as const) {
    const empty = block({ id: "c", kind, title: "Plan" });
    assertEquals(entryOf(empty).name, `${noun}, Plan`, kind);
    assertEquals(entryOf(empty, held("c", 1)).name, `${noun}, Plan, 1 block`, kind);
    assertEquals(entryOf(empty, held("c", 3)).name, `${noun}, Plan, 3 blocks`, kind);
  }
  // An untitled group is not "Group, Group".
  assertEquals(entryOf(block({ id: "g", kind: "group" }), held("g", 2)).name, "Group, 2 blocks");
  assertEquals(entryOf(block({ id: "f", kind: "frame" })).name.startsWith("Frame"), true);
});

Deno.test("every state follows the place, for frame, group, drawing and image", () => {
  for (const kind of ["frame", "group", "stroke", "image"]) {
    const base = block({ id: "x", kind, title: "Name", points: [0, 0, 1] });
    const parent = block({ id: "f", kind: "frame", title: "Plan" });
    assertEquals(entryOf({ ...base, parent: "f" }, [parent]).description, "1 of 1 in Plan", kind);
    assertEquals(
      entryOf({ ...base, locked: true }).description,
      "1 of 1 on the board, Locked",
      kind,
    );
    assert(
      entryOf({ ...base, lockedBy: { kind: "agent", name: "Scout" } }).description.includes(
        "Scout",
      ),
      kind,
    );
    assertEquals(
      entryOf({ ...base, collapsed: true }).description,
      "1 of 1 on the board, Collapsed",
      kind,
    );
    const found = mirrorOf([base], ["x"], undefined, undefined, { matches: ["x"] }).entries[0];
    assertEquals(found?.description, "1 of 1 on the board, Search match 1 of 1", kind);
  }
});

Deno.test("drawing: its points in the singular and plural, none said only as a drawing", () => {
  assertEquals(
    entryOf(block({ id: "a", kind: "stroke", points: [0, 0, 1] })).name,
    "Drawing, 1 point",
  );
  assertEquals(
    entryOf(block({ id: "b", kind: "stroke", points: [0, 0, 1, 1, 1, 1, 2, 2, 1] })).name,
    "Drawing, 3 points",
  );
  assertEquals(entryOf(block({ id: "c", kind: "stroke", points: [] })).name, "Drawing");
  // A half point left over by a cut list is not counted.
  assertEquals(
    entryOf(block({ id: "d", kind: "stroke", points: [0, 0, 1, 5, 5] })).name,
    "Drawing, 1 point",
  );
});

Deno.test("image: its name, then its alt text or that it has none, never both in the name", () => {
  const image = block({ id: "i", kind: "image", title: "Site plan", text: "Ground floor plan" });
  assertEquals(entryOf(image).name, "Image, Site plan, alt text: Ground floor plan");
  assertEquals(entryOf({ ...image, text: "  " }).name, "Image, Site plan, no alt text");
  assertEquals(
    entryOf({ ...image, title: "", text: "" }).name,
    "Image, Untitled image, no alt text",
  );
  assertEquals(entryOf(image).description, "1 of 1 on the board");
});

Deno.test("a count that changes is said once settled, and a first look says nothing", () => {
  const frame = block({ id: "f", kind: "frame", title: "Plan" });
  const first = countedChange(null, frame, [frame, ...held("f", 2)]);
  assertEquals(first.say, null);
  const grown = countedChange(first.now, frame, [frame, ...held("f", 3)]);
  assertEquals(grown.say, "Frame, Plan, 3 blocks");
  const same = countedChange(grown.now, frame, [frame, ...held("f", 3)]);
  assertEquals(same.say, null);
  const drawing = block({ id: "w", kind: "stroke", points: [0, 0, 1] });
  const more = { ...drawing, points: [0, 0, 1, 1, 1, 1] };
  const drawn = countedChange(countedChange(null, drawing, [drawing]).now, more, [more]);
  assertEquals(drawn.say, "Drawing, 2 points");
  const picture = block({ id: "i", kind: "image", title: "Plan", text: "" });
  const described = { ...picture, text: "A floor plan" };
  const said = countedChange(countedChange(null, picture, [picture]).now, described, [described]);
  assertEquals(said.say, "Image, Plan, alt text: A floor plan");
});

Deno.test("hostile: direction marks, zero-width letters, endless and prototype names read as plain text", () => {
  for (const kind of ["frame", "group", "image"]) {
    const reversed = entryOf(block({ id: "h", kind, title: `gnp.${BIDI}exe${ZERO_WIDTH}` }));
    assert(!reversed.name.includes(BIDI) && !reversed.name.includes(ZERO_WIDTH), kind);
    const long = entryOf(block({ id: "l", kind, title: "a".repeat(10_000) }));
    assert([...long.name].length <= MIRROR_NAME, `${kind} ${[...long.name].length}`);
    for (const word of PROTOTYPE_WORDS) {
      assert(entryOf(block({ id: "p", kind, title: word })).name.includes(word), `${kind} ${word}`);
    }
  }
  // Alt text is cut too, and its hidden characters taken out.
  const alt = entryOf(
    block({ id: "a", kind: "image", title: "x", text: `${BIDI}${"b".repeat(5000)}` }),
  );
  assert(!alt.name.includes(BIDI) && [...alt.name].length <= MIRROR_NAME, "image alt text");
  // A drawing at the most points a drawing may hold is counted, not listed.
  const many = block({ id: "m", kind: "stroke", points: new Array(MAX_STROKE_POINTS * 3).fill(0) });
  assertEquals(entryOf(many).name, `Drawing, ${MAX_STROKE_POINTS.toLocaleString("en-US")} points`);
});
