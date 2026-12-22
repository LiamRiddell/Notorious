/**
 * @module
 * Where the chips that point to off-screen collaborators sit (#161, ADR-0228). Ordinary: a pointer
 * off to the right puts a chip on the right edge, EDGE_INSET in, level with the middle; one below
 * and to the left sits on the corner's line. Boundary: a pointer exactly on the edge or inside
 * is in view and gets no chip, a window smaller than the inset puts the chip on its middle,
 * pointers within MERGE_DISTANCE merge and those further apart do not, a person without a pointer
 * and a hidden (idle) session get none. Hostile: non-finite and enormous coordinates, a
 * zero-sized window, prototype names as sessions, and a thousand pointers.
 */
import { assert, assertEquals } from "@std/assert";
import {
  assertFasterThan,
  expectPrototypeUntouched,
  NUMERIC_EDGES,
  PROTOTYPE_WORDS,
} from "#test-kit";
import {
  chipCall,
  chipFor,
  chipLabel,
  type ChipMember,
  EDGE_INSET,
  edgeChips,
  MAX_CHIP_PEERS,
  MERGE_DISTANCE,
} from "../src/edgeChips.ts";
import type { PresenceEntry } from "../src/types.ts";

const CAMERA = { x: 0, y: 0, zoom: 1 };

/**
 * Someone whose pointer is at `cursor`, or nowhere.
 */
function at(
  session: string,
  cursor: { x: number; y: number } | null,
  kind: PresenceEntry["kind"] = "person",
  name = session,
): PresenceEntry {
  return { session, name, kind, cursor, selection: [] };
}

Deno.test("edge chips: a pointer off to the right sits on the right edge level with the middle", () => {
  const [chip] = edgeChips([at("s1", { x: 5_000, y: 300 })], CAMERA, 1_000, 600);
  assertEquals(chip?.x, 1_000 - EDGE_INSET);
  assertEquals(chip?.y, 300);
  assertEquals(chip?.angle, 0);
});

Deno.test("edge chips: a pointer below and to the left sits on the line from the middle to it", () => {
  const [chip] = edgeChips([at("s1", { x: -1_000, y: 1_100 })], CAMERA, 1_000, 600);
  assert(chip !== undefined);
  // The line from (500, 300) to (-1000, 1100) meets the inset left edge first.
  assert(Math.abs(chip.x - EDGE_INSET) < 1e-9);
  const slope = (1_100 - 300) / (-1_000 - 500);
  assert(Math.abs((chip.y - 300) / (chip.x - 500) - slope) < 1e-9);
  assert(chip.x >= EDGE_INSET - 1e-9 && chip.x <= 1_000 - EDGE_INSET);
});

Deno.test("edge chips: the camera's pan and zoom decide what is off screen", () => {
  const near = at("s1", { x: 800, y: 100 });
  assertEquals(edgeChips([near], CAMERA, 1_000, 600).length, 0, "in view");
  assertEquals(edgeChips([near], { x: 0, y: 0, zoom: 2 }, 1_000, 600).length, 1, "zoomed in");
  assertEquals(edgeChips([near], { x: -600, y: 0, zoom: 1 }, 1_000, 600).length, 1, "panned away");
});

Deno.test("edge chips: boundary: on the edge or inside is in view; a window too small centers the chip", () => {
  assertEquals(chipFor({ x: 1_000, y: 600 }, 1_000, 600), null, "exactly on the corner");
  assertEquals(chipFor({ x: 0, y: 0 }, 1_000, 600), null);
  assertEquals(chipFor({ x: 1_000.5, y: 300 }, 1_000, 600)?.x, 1_000 - EDGE_INSET);
  const tiny = chipFor({ x: 400, y: 5 }, 20, 20);
  assertEquals(tiny, { x: 10, y: 10, angle: Math.atan2(-5, 390) });
});

Deno.test("edge chips: pointers close together merge; those further apart do not", () => {
  const close = edgeChips(
    [at("s1", { x: 5_000, y: 300 }), at("s2", { x: 5_000, y: 300 + MERGE_DISTANCE - 2 })],
    CAMERA,
    1_000,
    600,
  );
  assertEquals(close.length, 1);
  assertEquals(close[0]?.members.map((member) => member.session), ["s1", "s2"]);
  const apart = edgeChips(
    [at("s1", { x: 5_000, y: 100 }), at("s2", { x: 5_000, y: 500 })],
    CAMERA,
    1_000,
    600,
  );
  assertEquals(apart.length, 2);
});

Deno.test("edge chips: no pointer, a hidden session and a pointer in view get none", () => {
  const people = [
    at("s1", null),
    at("s2", { x: 5_000, y: 300 }),
    at("s3", { x: 100, y: 100 }),
    at("s4", { x: -5_000, y: 300 }, "agent"),
  ];
  assertEquals(edgeChips(people, CAMERA, 1_000, 600).map((chip) => chip.members[0]?.session), [
    "s2",
    "s4",
  ]);
  assertEquals(
    edgeChips(people, CAMERA, 1_000, 600, new Set(["s2"])).map((chip) => chip.members[0]?.session),
    ["s4"],
    "idle collaborators are left out",
  );
});

Deno.test("edge chips: the label names who the chip goes to", () => {
  const [one] = edgeChips([at("s1", { x: 5_000, y: 300 }, "person", "Ayo")], CAMERA, 1_000, 600);
  assert(one !== undefined);
  assertEquals(chipLabel(one), "Go to Ayo");
  const [two] = edgeChips(
    [at("s1", { x: 5_000, y: 300 }, "person", "Ayo"), at("s2", { x: 5_000, y: 301 }, "agent", " ")],
    CAMERA,
    1_000,
    600,
  );
  assert(two !== undefined);
  assertEquals(chipLabel(two), "Go to Ayo, Someone");
  const [markup] = edgeChips(
    [at("s9", { x: 5_000, y: 300 }, "person", "<b>x</b>")],
    CAMERA,
    1_000,
    600,
  );
  assert(markup !== undefined);
  assertEquals(chipLabel(markup), "Go to <b>x</b>");
});

Deno.test("edge chips: hostile: non-finite, enormous and zero-sized values make no chip and no error", () => {
  for (const edge of [...NUMERIC_EDGES, Number.NaN, Infinity, -Infinity, 1e300]) {
    if (!Number.isFinite(edge) || Math.abs(edge) >= 1e12) {
      assertEquals(chipFor({ x: edge, y: 0 }, 1_000, 600), null, String(edge));
      assertEquals(chipFor({ x: 0, y: edge }, 1_000, 600), null, String(edge));
    }
    assertEquals(chipFor({ x: 5_000, y: 0 }, edge, 600) === null || edge > 0, true);
    edgeChips([at("s1", { x: edge, y: edge })], { x: edge, y: edge, zoom: edge }, edge, edge);
  }
  assertEquals(edgeChips([at("s1", { x: 5_000, y: 0 })], CAMERA, 0, 0), []);
});

Deno.test("edge chips: hostile: prototype words as sessions are ordinary people", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      const chips = edgeChips([at(word, { x: 5_000, y: 300 }, "person", word)], CAMERA, 1_000, 600);
      assertEquals(chips[0]?.members[0]?.session, word);
      assertEquals(
        edgeChips([at("s1", { x: 5_000, y: 300 })], CAMERA, 1_000, 600, new Set([word])).length,
        1,
      );
    }
  });
});

Deno.test("edge chips: hostile: a thousand pointers are cut at the limit and stay quick", () => {
  const crowd = Array.from(
    { length: 1_000 },
    (_, index) => at(`s${index}`, { x: 2_000 + index * 40, y: (index % 7) * 90 }),
  );
  const started = performance.now();
  const chips = edgeChips(crowd, CAMERA, 1_000, 600);
  const members = chips.reduce((total, chip) => total + chip.members.length, 0);
  assert(members <= MAX_CHIP_PEERS, String(members));
  assertFasterThan(performance.now() - started, 50, "well under a frame's budget at this size");
});

Deno.test("edge chips: Shift+click follows only while following is offered, and glides otherwise (#1605)", () => {
  const ayo: ChipMember = {
    session: "s7",
    name: "Ayo",
    kind: "person",
    cursor: { x: 5_000, y: 300 },
  };
  // A plain click glides; Shift follows while the plugin offers it, and glides when it does not.
  assertEquals(chipCall(ayo, false, true), {
    command: "app.view.center_on",
    input: { x: 5_000, y: 300 },
  });
  assertEquals(chipCall(ayo, true, true), {
    command: "app.view.follow",
    input: { session: "s7" },
  });
  assertEquals(chipCall(ayo, true, false), {
    command: "app.view.center_on",
    input: { x: 5_000, y: 300 },
  }, "with the presence plugin off, a Shift+click glides as a click does");
  for (const word of PROTOTYPE_WORDS) {
    const member: ChipMember = {
      session: word,
      name: word,
      kind: "person",
      cursor: { x: 0, y: 0 },
    };
    assertEquals(chipCall(member, true, true).input, { session: word });
  }
});

Deno.test("edge chips: the chip is placed from kit tokens, with the resting card lift and no pixel literal (#1872, V24 and V25)", async () => {
  const source = await Deno.readTextFile(new URL("../src/edgeChips.tsx", import.meta.url));
  assert(source.includes("shadow-xs"), "a chip rests on shadow-xs");
  assert(!source.includes("shadow-card"), "the heavier card shadow is gone");
  // The arrow's size and place are multiples of the space unit, never a pixel count.
  assert(!/border-l-\[\d+px\]/.test(source), "the arrow's width is not a pixel literal");
  assert(!/(right|top): -?\d+[,\s}]/.test(source), "the arrow's place is not a pixel literal");
});
