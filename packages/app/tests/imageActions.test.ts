/**
 * @module
 * The board's side of an image's toolbar actions (#180, ADR-0124): the alt text field's keys save,
 * add a line or keep the text, the field hangs from the toolbar's button, the clipboard's picture
 * is read for Ctrl+Shift+R, or none, and the page's commands reach the port for the image named.
 * The toolbar's rows are the images plugin's (its `tests/imageRows.test.ts`, ADR-0388).
 */
import { assertEquals, assertRejects, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { altTextAnchor, altTextKey } from "../src/altTextField.tsx";
import { clipboardPicture } from "../src/clipboardPicture.ts";
import { recordingPort } from "./recordingPort.ts";
import { PageCommands } from "../src/pageCommands/pageCommands.ts";

Deno.test("image actions: the alt text field's keys and where it hangs", () => {
  assertEquals(altTextKey("Enter", false), "save");
  assertEquals(altTextKey("Enter", true), "line");
  assertEquals(altTextKey("Escape", false), "keep");
  assertEquals(altTextKey("a", false), "type");
  assertEquals(altTextAnchor(null), null);
  const found: string[] = [];
  assertEquals(altTextAnchor({ querySelector: (selector) => (found.push(selector), null) }), null);
  assertEquals(found[0], "[data-context-toolbar] [data-control='picture.alt-text']");
});

Deno.test("image actions: the clipboard's first picture, or none when it holds none or refuses", async () => {
  const blob = new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], { type: "image/png" });
  const read = (items: { types: string[]; getType: (type: string) => Promise<Blob> }[]) => ({
    read: () => Promise.resolve(items),
  });
  const picture = await clipboardPicture(read([
    { types: ["text/plain"], getType: () => Promise.resolve(new Blob(["x"])) },
    { types: ["image/png"], getType: () => Promise.resolve(blob) },
  ]));
  assertEquals(picture?.bytes, new Uint8Array([0x89, 0x50, 0x4e, 0x47]));
  assertEquals(
    await clipboardPicture(read([{ types: ["text/plain"], getType: () => Promise.resolve(blob) }])),
    null,
  );
  assertEquals(
    await clipboardPicture({
      read: () => Promise.reject(new DOMException("denied", "NotAllowedError")),
    }),
    null,
  );
  // A failure the platform does not give is thrown on.
  await assertRejects(
    () => clipboardPicture({ read: () => Promise.reject(new RangeError("a bug in the page")) }),
    RangeError,
  );
});

Deno.test("image actions: the page's commands reach the port for the image named", () => {
  const { port, log } = recordingPort();
  const commands = new PageCommands(port);
  commands.run("app.image.replace", { block: "b1" });
  commands.run("app.image.alt_text", { block: "b1" });
  commands.run("app.image.replace_from_clipboard", {});
  assertEquals(log.slice(-3), ["replace b1", "alt text b1", "replace from clipboard"]);
});

Deno.test("image actions: Save, Copy picture and Alt text name an image or take the selected one (#1896)", () => {
  const { port, log } = recordingPort();
  const commands = new PageCommands(port);
  commands.run("app.image.save", { block: "b1" });
  commands.run("app.image.save", {});
  commands.run("app.image.copy_picture", { block: "b2" });
  commands.run("app.image.copy_picture", {});
  commands.run("app.image.alt_text", {});
  assertEquals(log.slice(-5), [
    "save picture b1",
    "save picture undefined",
    "copy picture b2",
    "copy picture undefined",
    "alt text undefined",
  ]);
});

Deno.test("hostile: Save, Copy picture and Alt text refuse a block that is no id, and never reach the port (#1896)", () => {
  const { port, log } = recordingPort();
  const commands = new PageCommands(port);
  const before = log.length;
  for (const command of ["app.image.save", "app.image.copy_picture", "app.image.alt_text"]) {
    for (
      const block of [
        "",
        "a".repeat(10_000),
        "../vault",
        "<script>alert(1)</script>",
        "ｂ１",
        ...PROTOTYPE_WORDS.map((word) => `${word} `),
      ]
    ) {
      assertThrows(() => commands.run(command, { block }));
    }
    assertThrows(() => commands.run(command, { block: 7 }));
  }
  assertEquals(log.length, before);
  // A prototype word is only an id: the port is asked for it, and nothing on a prototype changes.
  for (const word of PROTOTYPE_WORDS) {
    if (/^[A-Za-z0-9_-]{1,64}$/.test(word)) commands.run("app.image.save", { block: word });
  }
  assertEquals(log.length, before + PROTOTYPE_WORDS.length);
});
