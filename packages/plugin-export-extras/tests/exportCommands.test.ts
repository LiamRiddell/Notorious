/**
 * @module
 * The export extras plugin's commands (ADR-0364): three render commands an agent calls for a
 * picture, which read the core's inputs, and the person's Copy as image with its key, each owned by
 * the plugin's manifest and found by its tool name in a registry composed with the plugin, and in
 * none without it. Hostile: a theme off the three, a prototype word and a field not described are
 * refused, and the prototype is left untouched.
 */
import "#every-plugin-model";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import {
  COPY_IMAGE_BLOCKS_INPUT,
  createRegistry,
  EXPORT_IMAGE_INPUT,
  EXPORT_PDF_INPUT,
  EXPORT_SVG_INPUT,
  InputError,
} from "@notorious/commands";
import { pluginOfCommand } from "@notorious/plugins";
import {
  COPY_IMAGE_INPUT,
  COPY_IMAGE_VIEW,
  EXPORT_EXTRAS_COMMANDS,
  RENDER_EXTRAS,
} from "../commands.ts";

Deno.test("the plugin's commands are its manifest's, in order, and a composed registry finds each by its tool", () => {
  // The plugin hands the registry the commands its manifest names, in order.
  assertEquals(EXPORT_EXTRAS_COMMANDS.plugin, "exportExtras");
  const names = EXPORT_EXTRAS_COMMANDS.commands.map((command) => command.name);
  assertEquals(names, [
    "board.clipboard.copy_image",
    "board.export.image",
    "board.export.svg",
    "board.export.pdf",
    "app.selection.copy_image",
  ]);
  for (const name of names) assertEquals(pluginOfCommand(name), "exportExtras", name);
  const composed = createRegistry([EXPORT_EXTRAS_COMMANDS]);
  const shared = createRegistry();
  for (
    const [tool, name] of [
      ["board_clipboard_copy_image", "board.clipboard.copy_image"],
      ["board_export_image", "board.export.image"],
      ["board_export_svg", "board.export.svg"],
      ["board_export_pdf", "board.export.pdf"],
      ["app_selection_copy_image", "app.selection.copy_image"],
    ] as const
  ) {
    assertEquals(composed.fromTool(tool)?.name, name, tool);
    assertEquals(shared.fromTool(tool), undefined, `${tool} is not the shared packages'`);
  }
});

Deno.test("the render commands read the core's inputs and only read", () => {
  assertEquals(RENDER_EXTRAS.map((command) => [command.kind, command.effect]), [
    ["render", "read"],
    ["render", "read"],
    ["render", "read"],
    ["render", "read"],
  ]);
  assert(RENDER_EXTRAS[0]?.input === COPY_IMAGE_BLOCKS_INPUT, "copy image reads the core's input");
  assert(RENDER_EXTRAS[1]?.input === EXPORT_IMAGE_INPUT, "the board's PNG reads the core's input");
  assert(RENDER_EXTRAS[2]?.input === EXPORT_SVG_INPUT, "the board's SVG reads the core's input");
  assert(RENDER_EXTRAS[3]?.input === EXPORT_PDF_INPUT, "the PDF reads the core's input");
  assert(Object.isFrozen(RENDER_EXTRAS) && Object.isFrozen(EXPORT_EXTRAS_COMMANDS.commands));
});

Deno.test("Copy as image is a view command on Ctrl+Shift+C, whatever has the focus", () => {
  assertEquals(COPY_IMAGE_VIEW.kind, "view");
  assertEquals(COPY_IMAGE_VIEW.keys, [{ keys: "Ctrl+Shift+C", when: "always" }]);
  for (const input of [{}, { theme: "light" }, { theme: "dark" }, { theme: "current" }]) {
    assertEquals(COPY_IMAGE_INPUT.read(input, "input"), input);
  }
});

Deno.test("hostile: a theme off the three, a field not described or a prototype word is refused", async () => {
  await expectPrototypeUntouched(() => {
    // A misspelled or look-alike theme, script-shaped text, a field not described, prototype
    // words as the theme or as a field, and input that is no object at all.
    const refused: unknown[] = [
      { theme: "Light" },
      { theme: "sepia" },
      { theme: "" },
      { theme: 1 },
      { theme: "<script>alert(1)</script>" },
      { theme: "liɡht" },
      { extra: 1 },
      ...PROTOTYPE_WORDS.map((word) => ({ theme: word })),
      ...PROTOTYPE_WORDS.map((word) => ({ [word]: "light" })),
      JSON.parse('{"__proto__":{"polluted":true}}'),
      null,
      [],
    ];
    // Each is refused as invalid input, never read as a property.
    for (const input of refused) {
      assertThrows(
        () => COPY_IMAGE_INPUT.read(input, "input"),
        InputError,
        undefined,
        JSON.stringify(input),
      );
    }
  });
});
