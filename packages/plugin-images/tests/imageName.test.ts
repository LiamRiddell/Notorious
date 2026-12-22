/**
 * @module
 * An image's name (#1898, ADR-0450): the stored `title`, the file's name at a drop or a paste,
 * shown in the image's header and renamed there from F2 and a double press on the header's name,
 * while Enter and a double click on the picture still crop. Hostile: names that are markup, prototype
 * words or far too long, written to JSON Canvas and read back.
 */
import "#plugin-words";
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import type { Block } from "@notorious/model/blocks";
import { IMAGE } from "../src/imageDefinition.ts";
import { IMAGE_VIEW } from "../src/imageView.ts";

/**
 * An image named `title`, as the board stores it.
 */
function named(title: string): Block {
  return {
    id: "n",
    kind: "image",
    x: 0,
    y: 0,
    w: 10,
    h: 10,
    title,
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: {},
    image: { asset: `${"b".repeat(64)}.png`, width: 10, height: 10 },
  };
}

/**
 * The name an image keeps through JSON Canvas: written to a node, then read back.
 */
function throughJsonCanvas(title: string): string | undefined {
  const node = IMAGE.formats.jsonCanvas.write(named(title), []);
  return IMAGE.formats.jsonCanvas.read(node, { id: "n", x: 0, y: 0, w: 10, h: 10 })?.title;
}

Deno.test("image name: the title is the image's name, renamed in place from its header", () => {
  assertEquals(IMAGE.fields.title, "name");
  assertEquals(IMAGE.interaction.header?.icon, "image");
  assertEquals(
    IMAGE.interaction.activation,
    "crop",
    "Enter and a double click on the picture crop",
  );
  const editing = IMAGE_VIEW.editing;
  assert(editing !== null);
  assertEquals(editing.fields, ["title"]);
  assertEquals(editing.onEnter, { field: "title", entry: "select-all" });
  assertEquals(editing.onPointer({ x: 3, y: 4 }), {
    field: "title",
    entry: "pointer",
    caret: { x: 3, y: 4 },
  });
  assertEquals(editing.textSize(named("Site plan")), null, "its name is drawn at one size");
  assert(IMAGE_VIEW.opens !== null, "a double click on the picture still crops");
});

Deno.test("image name: the CSV names its column name, and JSON Canvas keeps the name through a round trip", () => {
  const csv = IMAGE.formats.csv;
  assert("columns" in csv);
  assertEquals(csv.columns.slice(0, 3), ["file", "alt", "name"]);
  assertEquals(throughJsonCanvas("Site plan"), "Site plan");
  assertEquals(throughJsonCanvas(""), "");
});

Deno.test("hostile: a name that is markup, a prototype word or far too long is text, never a field or a crash", () => {
  assertEquals(throughJsonCanvas("<img src=x onerror=alert(1)>"), "<img src=x onerror=alert(1)>");
  for (const word of PROTOTYPE_WORDS) assertEquals(throughJsonCanvas(word), word);
  assertEquals(
    throughJsonCanvas("x".repeat(100_000)),
    "",
    "a name past the title's limit is dropped",
  );
  assertEquals(throughJsonCanvas("a\uD800b"), "", "text that is not well formed is dropped");
  assertEquals(Object.hasOwn(Object.prototype, "title"), false);
});

/**
 * An image named `title` with `alt` text, its picture in `state` when it has one.
 */
function announced(title: string, alt: string, state?: "ready" | "missing" | "failed") {
  const picture = state === undefined
    ? {}
    : { picture: { state, bitmap: null, url: "", color: 0x336699 } as const };
  const block = { ...named(title), text: alt, ...picture };
  return {
    name: IMAGE_VIEW.accessibleName?.(block),
    summary: IMAGE_VIEW.accessibleSummary?.(block),
  };
}

Deno.test("image announced: the file name and the alt text are said, a failed picture says so (#3457)", () => {
  assertEquals(announced("harbor.png", "A harbor at dusk", "ready"), {
    name: "harbor.png",
    summary: "alt text: A harbor at dusk",
  });
  assertEquals(announced("harbor.png", "", "ready"), {
    name: "harbor.png",
    summary: "no alt text",
  });
  assertEquals(announced("harbor.png", "A harbor at dusk", "failed"), {
    name: "harbor.png",
    summary: "alt text: A harbor at dusk, picture can't be shown",
  });
  assertEquals(
    announced("harbor.png", "", "failed").summary,
    "no alt text, picture can't be shown",
  );
  // A picture still on its way is not a failure.
  assertEquals(announced("harbor.png", "", "missing").summary, "no alt text");
  assertEquals(announced("", "", undefined), { name: "Untitled image", summary: "no alt text" });
});

Deno.test("hostile: an image's name and alt text with spaces, markup or prototype words are plain words", () => {
  assertEquals(
    announced("  a " + String.fromCharCode(10, 9) + " b  ", " x " + String.fromCharCode(10) + " y ")
      .name,
    "a b",
  );
  assertEquals(announced("<img src=x onerror=alert(1)>", "<b>").summary, "alt text: <b>");
  for (const word of PROTOTYPE_WORDS) assertEquals(announced(word, word).name, word);
  assertEquals(
    announced("n", "x".repeat(10_000), "failed").summary?.endsWith("can't be shown"),
    true,
  );
});
