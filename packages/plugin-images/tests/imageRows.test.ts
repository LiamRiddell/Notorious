/**
 * @module
 * The image's toolbar and card (#180, ADR-0124): Replace and Alt text act on one unlocked image and
 * say why not otherwise, Alt text carries a warning while the image has none, and the card's border
 * rings the picture inset by it, its corners rounding both.
 */
import "#plugin-words";
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import type { SceneBlock } from "@notorious/app/plugin";
import {
  altTextMissing,
  oneImageEnabled,
  oneImageReadable,
  PICTURE_SECTION,
} from "../src/imageRows.ts";
import { pictureEdgeStyles, pictureStyle } from "../src/imageCard.tsx";
import {
  IMAGE_MAKES,
  IMAGE_VIEW,
  imageAccessibleName,
  imageAccessibleSummary,
  imageMenuRows,
} from "../src/imageView.ts";

/**
 * An image block, unlocked, with no alt text unless given.
 */
function image(id: string, fields: Partial<SceneBlock> = {}): SceneBlock {
  return {
    id,
    kind: "image",
    x: 0,
    y: 0,
    w: 400,
    h: 300,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: {},
    image: { asset: `${"aa".repeat(32)}.png`, width: 400, height: 300 },
    ...fields,
  };
}

Deno.test("image actions: one unlocked image, or why not; both on one image", () => {
  assertEquals(oneImageEnabled({ blocks: [image("a")] }), true);
  assertEquals(oneImageEnabled({ blocks: [] }), { reason: "Select one image" });
  assertEquals(oneImageEnabled({ blocks: [image("a"), image("b")] }), {
    reason: "Select one image",
  });
  assertEquals(oneImageEnabled({ blocks: [image("a", { locked: true })] }), {
    reason: "Unlock to edit",
  });
  assertEquals(altTextMissing({ blocks: [image("a")] }), "No alt text yet");
  assertEquals(altTextMissing({ blocks: [image("a", { text: " \n " })] }), "No alt text yet");
  assertEquals(altTextMissing({ blocks: [image("a", { text: "Gate" })] }), undefined);
  assertEquals(altTextMissing({ blocks: [image("a"), image("b")] }), undefined);
  const [, , alt, crop] = PICTURE_SECTION.controls;
  assert(crop !== undefined && "command" in crop.action);
  assertEquals(crop.action.inputs({ blocks: [image("a")] }), [{ block: "a" }]);
  assertEquals(crop.action.inputs({ blocks: [image("a", { locked: true })] }), []);
  assert(alt !== undefined && "command" in alt.action);
  assertEquals(alt.action.inputs({ blocks: [image("a")] }), [{ block: "a" }]);
});

Deno.test("image card: a border rings the picture inset by it, and corners round both (#180)", () => {
  const edges = pictureEdgeStyles(
    { style: { border: "blue", borderWidth: 6, cornerRadius: 20 } },
    400,
    300,
  );
  assertEquals(edges.picture.inset, 6);
  assertEquals(edges.picture.borderRadius, 14);
  assertEquals(edges.ring?.borderRadius, 20);
  assert(String(edges.ring?.border).startsWith("6px solid "));
  // No border: no ring, the picture filling the box with its corners rounded.
  const plain = pictureEdgeStyles({ style: { cornerRadius: 10 } }, 400, 300);
  assertEquals([plain.ring, plain.picture.inset, plain.picture.borderRadius], [null, 0, 10]);
  // Hostile sizes and values never turn the picture inside out.
  const odd = pictureEdgeStyles(
    { style: { border: "red", borderWidth: 24, cornerRadius: -3 } },
    10,
    8,
  );
  assertEquals(odd.picture.inset, 4);
  assertEquals(odd.picture.borderRadius, undefined);
});

Deno.test("image view: its rows and its make row say their words, and name their commands", () => {
  // The reference whiteboard's order (#1896): Replace, Download, Alt text, Crop, Size.
  assertEquals(PICTURE_SECTION.controls.map((control) => control.label), [
    "Replace image",
    "Download",
    "Alt text",
    "Crop",
    "Size",
  ]);
  assertEquals(IMAGE_MAKES.map((row) => [row.label, row.description, row.command]), [
    ["Image", "Pictures from this computer", "app.image.open"],
  ]);
  const commands = IMAGE_VIEW.toolbar.flatMap((section) =>
    section.controls.flatMap((control) =>
      "command" in control.action
        ? [control.action.command]
        : "choices" in control.action
        ? control.action.choices.map((choice) => choice.command)
        : []
    )
  );
  for (
    const command of [
      "app.image.crop",
      "app.image.replace",
      "app.image.replace_from_clipboard",
      "app.image.save",
      "board.image.size",
      "app.image.alt_text",
    ]
  ) {
    assert(commands.some((name) => name === command), command);
  }
  // A double click or Enter crops the image (ADR-0124); it has no tool that places it with a click.
  assertEquals(IMAGE_VIEW.opens?.(image("a")), {
    command: "app.image.crop",
    input: { block: "a" },
  });
  assertEquals(IMAGE_VIEW.tool, null);
  assertEquals(IMAGE_VIEW.kind, "image");
});

Deno.test("image card: a cropped picture is scaled so the part it shows fills the card", () => {
  assertEquals(pictureStyle(), { display: "block", width: "100%", height: "100%" });
  assertEquals(pictureStyle({ x: 0.25, y: 0.5, w: 0.5, h: 0.25 }), {
    display: "block",
    position: "absolute",
    width: "200%",
    height: "400%",
    left: "-50%",
    top: "-200%",
    maxWidth: "none",
  });
});

Deno.test("image view: Replace lists the computer and the clipboard, Size the original and half (#1896)", () => {
  const [replace, , , , size] = PICTURE_SECTION.controls;
  assert(replace !== undefined && size !== undefined);
  assert("choices" in replace.action && "choices" in size.action);
  assertEquals(replace.action.choices.map((choice) => [choice.label, choice.command]), [
    ["From this computer", "app.image.replace"],
    ["From the clipboard", "app.image.replace_from_clipboard"],
  ]);
  // The label agrees with the key: Ctrl+Shift+R replaces from the clipboard.
  assertEquals(replace.action.choices[1]?.shortcut, "Ctrl Shift R");
  assertEquals(replace.action.choices[0]?.shortcut, undefined);
  assertEquals(size.action.choices.map((choice) => choice.label), [
    "Original size (1x)",
    "Half of original size (0.5x)",
  ]);
  const one = { blocks: [image("a")] };
  const two = { blocks: [image("a"), image("b")] };
  assertEquals(size.action.choices[1]?.inputs(two), [{ ids: ["a", "b"], size: "half" }]);
  assertEquals(size.action.choices[0]?.inputs(one), [{ ids: ["a"], size: "original" }]);
  assertEquals(size.action.choices[0]?.inputs({ blocks: [] }), []);
  // Replace names one image only, and a locked one none.
  assertEquals(replace.action.choices[0]?.inputs(two), []);
  assertEquals(replace.action.choices[0]?.inputs(one), [{ block: "a" }]);
  assertEquals(replace.action.choices[1]?.inputs(two), []);
  assertEquals(replace.action.choices[1]?.inputs(one), [{}]);
  assertEquals(size.action.choices[0]?.inputs({ blocks: [{ ...image("a"), locked: true }] }), []);
});

Deno.test("image view: Download reads one image, locked or not, and names the picture's save (#1896)", () => {
  const [, download] = PICTURE_SECTION.controls;
  assert(download !== undefined && "command" in download.action);
  assertEquals(download.label, "Download");
  assertEquals(download.action.command, "app.image.save");
  assertEquals(oneImageReadable({ blocks: [image("a")] }), true);
  assertEquals(oneImageReadable({ blocks: [image("a", { locked: true })] }), true);
  assertEquals(oneImageReadable({ blocks: [] }), { reason: "Select one image" });
  assertEquals(oneImageReadable({ blocks: [image("a"), image("b")] }), {
    reason: "Select one image",
  });
  assertEquals(download.action.inputs({ blocks: [image("a", { locked: true })] }), [
    { block: "a" },
  ]);
  assertEquals(download.action.inputs({ blocks: [image("a"), image("b")] }), []);
  // Alt text carries the key Ctrl+Alt+A the command is bound to.
  const alt = PICTURE_SECTION.controls[2];
  assertEquals(alt?.shortcut, "Ctrl Alt A");
});

Deno.test("image menu: Crop, Replace, Edit alt text and Export's two picture rows, for one image (#1896)", () => {
  const rows = imageMenuRows([image("a")]);
  assertEquals(rows.map((row) => row.id), [
    "crop",
    "replace",
    "edit-alt-text",
    "image.export.save",
    "image.export.copy",
  ]);
  // Every row the image's interaction row declares is among them, and at most four are declared.
  const declared = IMAGE_VIEW.definition.interaction.kindRows;
  assertEquals([...declared], ["crop", "replace", "edit-alt-text", "flip"]);
  for (const id of declared.filter((each) => each !== "flip")) {
    assert(rows.some((row) => row.id === id), id);
  }
  assertEquals(rows[0]?.does, { command: "app.image.crop", input: { block: "a" } });
  const replace = rows[1]?.does;
  assert(replace !== undefined && "items" in replace);
  assertEquals(replace.items.map((row) => row.kbd), [undefined, "Ctrl Shift R"]);
  assertEquals(replace.items.map((row) => "command" in row.does && row.does.command), [
    "app.image.replace",
    "app.image.replace_from_clipboard",
  ]);
  assertEquals(rows[2]?.kbd, "Ctrl Alt A");
  assertEquals(rows[3]?.does, { command: "app.image.save", input: { block: "a" } });
  assertEquals(rows[4]?.does, { command: "app.image.copy_picture", input: { block: "a" } });
  // Several images or none offer none of them, and the rows are frozen.
  assertEquals(imageMenuRows([image("a"), image("b")]), []);
  assertEquals(imageMenuRows([]), []);
  assert(Object.isFrozen(rows));
});

Deno.test("image card: a circle crop rounds the picture and its ring to half the shorter side (#1896)", () => {
  const circle = { image: { asset: "x", width: 400, height: 400, crop: shape() }, style: {} };
  const edges = pictureEdgeStyles(circle, 200, 200);
  assertEquals(edges.picture.borderRadius, 100);
  // Even a style with square corners, and a border, ring the circle: the ring takes the full radius.
  const ringed = pictureEdgeStyles(
    { ...circle, style: { border: "blue", borderWidth: 4, cornerRadius: 0 } },
    200,
    200,
  );
  assertEquals(ringed.ring?.borderRadius, 100);
  assertEquals(ringed.picture.borderRadius, 96);
  // A box that is not square takes half its shorter side, never more.
  assertEquals(pictureEdgeStyles(circle, 300, 200).picture.borderRadius, 100);
  // A crop with no shape keeps the corners the style chose.
  const plain = pictureEdgeStyles(
    { image: { asset: "x", width: 400, height: 400 }, style: { cornerRadius: 12 } },
    200,
    200,
  );
  assertEquals(plain.picture.borderRadius, 12);
});

/**
 * A circle crop of a whole square picture.
 */
function shape() {
  return { x: 0, y: 0, w: 1, h: 1, shape: "circle" as const };
}

Deno.test("image mirror: the sentence names the image and says its alt text or that it has none (#1898)", () => {
  const named = image("a", { title: "Site plan", text: "ground floor plan" });
  assertEquals(imageAccessibleName(named), "Site plan");
  assertEquals(imageAccessibleSummary(named), "alt text: ground floor plan");
  const bare = image("b", { title: "Site plan" });
  assertEquals(imageAccessibleSummary(bare), "no alt text");
  // No name and no alt text are still words, never empty; spaces and line breaks are none.
  assertEquals(imageAccessibleName(image("c")), "Untitled image");
  assertEquals(imageAccessibleSummary(image("c", { text: " \n\t " })), "no alt text");
  assertEquals(IMAGE_VIEW.accessibleName, imageAccessibleName);
  assertEquals(IMAGE_VIEW.accessibleSummary, imageAccessibleSummary);
});

Deno.test("hostile: an image's name and alt text are read as plain text in the sentence (#1898)", () => {
  for (
    const text of ["<script>alert(1)</script>", "a".repeat(10_000), "‮gnp.exe", ...PROTOTYPE_WORDS]
  ) {
    const sentence = imageAccessibleSummary(image("a", { text }));
    assertEquals(sentence, `alt text: ${text}`);
    assert(imageAccessibleName(image("a", { title: text })).length > 0);
  }
});
