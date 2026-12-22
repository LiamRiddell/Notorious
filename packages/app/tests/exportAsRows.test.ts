/**
 * @module
 * Each Export as row of the Board menu opens the export dialog on its own format (#3855): Markdown
 * on Markdown and JSON Canvas on JSON Canvas, with nothing selected as well as with a selection
 * (`exportPictureFor` decides what the dialog opens on).
 * Before, both rows ran `app.export.open` with no format, so both opened on the dialog's default.
 * Hostile: a format that is no format, a look-alike, a prototype name and blocks that are no ids
 * are refused before the dialog opens, and a picture of nothing still says so and opens nothing.
 */
import "#every-plugin-model";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import type { SceneBlock } from "@notorious/canvas";
import { InputError } from "@notorious/commands";
import { NO_STYLE } from "@notorious/model/blocks";
import type { NuiMenuItem } from "@notorious/ui/kit";
import { exportPictureFor, opensOnWholeBoard } from "../src/pictureName.ts";
import { PageCommands } from "../src/pageCommands/pageCommands.ts";
import { boardMenuAction, boardMenuItems, type BoardMenuView } from "../src/titleBarMenu.ts";
import { recordingPort } from "./recordingPort.ts";

/**
 * A board with a selection of two blocks, as the menu is drawn for it.
 */
const VIEW: BoardMenuView = {
  grid: "dots",
  snap: false,
  minimap: true,
  canUndo: true,
  canRedo: false,
  selected: 2,
  theme: "system",
};

/**
 * The rows under Board, Export as, in the order the menu shows them.
 */
function exportRows(): readonly Exclude<NuiMenuItem, string>[] {
  const rowsUnder = (
    items: readonly NuiMenuItem[] | undefined,
    value: string,
  ): readonly NuiMenuItem[] => {
    const found = items?.find((item) => typeof item !== "string" && item.value === value);
    return typeof found === "object" && Array.isArray(found.items) ? found.items : [];
  };
  const rows = rowsUnder(rowsUnder(boardMenuItems(VIEW), "board"), "board.export");
  assert(rows.length > 0, "Board has an Export as submenu");
  return rows.filter((row): row is Exclude<NuiMenuItem, string> => typeof row !== "string");
}

/**
 * Presses the row `value` and runs the command it names on a recording port, answering what the
 * port was asked to do.
 */
function press(value: string): readonly string[] {
  const { port, log } = recordingPort({ selection: [] });
  const action = boardMenuAction({ value }, VIEW);
  assert(action !== null && action.kind === "page", `${value} runs a page command`);
  new PageCommands(port).run(action.call.command, action.call.input);
  return log;
}

Deno.test("export as: Markdown opens the dialog on Markdown and JSON Canvas on JSON Canvas (#3855)", () => {
  assertEquals(press("board.export.markdown"), ["export picture selection as markdown"]);
  assertEquals(press("board.export.json-canvas"), ["export picture selection as canvas"]);
});

Deno.test("export as: every row under Export as names a format of its own, never the default", () => {
  const rows = exportRows();
  assert(rows.length >= 2, "Export as lists Markdown and JSON Canvas");
  const formats = new Set<string>();
  for (const row of rows) {
    const log = press(String(row.value));
    const format = /as (\w+)$/.exec(log[0] ?? "")?.[1];
    assert(format !== undefined, `${row.value} opens on a format: ${log}`);
    assert(!formats.has(format), `${row.value} repeats ${format}`);
    formats.add(format);
  }
});

/**
 * A block, a sticky unless another kind is given.
 */
function block(fields: Partial<SceneBlock> & Pick<SceneBlock, "id">): SceneBlock {
  return {
    kind: "sticky",
    x: 0,
    y: 0,
    w: 100,
    h: 100,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
    ...fields,
  };
}

const SCENE = {
  block: (id: string) => id === "f" ? block({ id, kind: "frame", title: "Week one" }) : undefined,
};

Deno.test("export as: the board's own files open on the whole board with nothing selected", () => {
  for (const format of ["markdown", "csv", "canvas"] as const) {
    assertEquals(exportPictureFor({ blocks: null, format }, [], SCENE), {
      blocks: [],
      name: null,
      format,
    });
    assert(opensOnWholeBoard(format), format);
  }
});

Deno.test("export as: a selection or named blocks are kept, and one named frame names the file", () => {
  assertEquals(exportPictureFor({ blocks: null, format: "markdown" }, ["a", "b"], SCENE), {
    blocks: ["a", "b"],
    name: null,
    format: "markdown",
  });
  assertEquals(exportPictureFor({ blocks: ["f"], format: "canvas" }, ["a"], SCENE), {
    blocks: ["f"],
    name: "Week one",
    format: "canvas",
  });
});

Deno.test("export as: a picture or a diagram of nothing is still refused, not opened on the board", () => {
  for (const format of [undefined, "png", "svg", "mmd"] as const) {
    assertEquals(
      exportPictureFor({ blocks: null, ...(format === undefined ? {} : { format }) }, [], SCENE),
      null,
      String(format),
    );
    assertEquals(opensOnWholeBoard(format), false, String(format));
  }
});

Deno.test("export as: hostile: formats and blocks out of shape are refused before the dialog opens", async () => {
  const { port, log } = recordingPort({ selection: [] });
  const commands = new PageCommands(port);
  // Near misses of the format's name, look-alike letters (a Cyrillic a), script-shaped text, an
  // oversized word, values of the wrong type, and blocks the schema does not allow.
  const bad: unknown[] = [
    { format: "json-canvas" },
    { format: "jsoncanvas" },
    { format: "Canvas" },
    { format: "canvas " },
    { format: "canvаs" },
    { format: "<script>alert(1)</script>" },
    { format: "x".repeat(10_000) },
    { format: null },
    { format: ["canvas"] },
    { format: "canvas", blocks: [] },
    { format: "canvas", blocks: "a" },
    { format: "canvas", blocks: ["a b"] },
    { format: "canvas", extra: true },
  ];
  await expectPrototypeUntouched(() => {
    // Prototype names are no formats either, and naming one leaves the prototype as it was.
    for (const word of PROTOTYPE_WORDS) bad.push({ format: word });
    for (const input of bad) {
      assertThrows(
        () => commands.run("app.export.open", input),
        InputError,
        undefined,
        String(input),
      );
    }
  });
  assertEquals(log, [], "nothing opened");
});
