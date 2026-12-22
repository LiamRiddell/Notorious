/**
 * @module
 * One tooltip (design specification 4.6, #1698): no chrome control sets a native `title`, which is
 * a second tooltip with its own delay and look. A control names itself with `data-tip` and the
 * page's tooltip (`documentTooltips.tsx`) says it, or it is an island button the island's
 * tooltip reads from its `aria-label`.
 */
import { assert, assertEquals } from "@std/assert";
import { fromFileUrl } from "@std/path";

const ROOT = fromFileUrl(new URL("../../", import.meta.url));

/**
 * The files whose controls are chrome: the context toolbar and its cells and popovers, the style
 * popover's swatches and lines, the people bar, the board's name and the edge chips.
 */
const CHROME_CONTROLS: readonly string[] = [
  "packages/app/src/toolbarCells.tsx",
  "packages/app/src/contextToolbar.tsx",
  "packages/app/src/choiceGrid.tsx",
  "packages/app/src/tileChoices.tsx",
  "packages/app/src/edgeChips.tsx",
  "packages/app/src/peopleBar.tsx",
  "packages/app/src/boardTitle.tsx",
  "packages/app/src/boardChrome.tsx",
  "packages/app/src/islandTooltips.tsx",
  "packages/app/src/railColumn.tsx",
  "packages/ui/src/react/styleSwatches.tsx",
  "packages/ui/src/react/styleLines.tsx",
  "packages/ui/src/react/styleBrand.tsx",
  "packages/ui/src/react/colorPicker.tsx",
];

/**
 * A `title` attribute written on an element in JSX.
 */
const NATIVE_TITLE = /(?<![\w-])title=[{"]/;

Deno.test("one tooltip: no chrome control sets a native title", async () => {
  const found: string[] = [];
  for (const path of CHROME_CONTROLS) {
    const text = await Deno.readTextFile(`${ROOT}${path}`);
    assert(text.length > 0, `${path} is a file of the repository`);
    if (NATIVE_TITLE.test(text)) found.push(path);
  }
  assertEquals(found, []);
});

Deno.test("one tooltip: the canvas names a cut name with data-tip, never its own title", async () => {
  const text = await Deno.readTextFile(`${ROOT}packages/canvas/src/nameTouch.ts`);
  assert(!/canvas\.title\s*=/.test(text), "no canvas.title assignment");
  assert(text.includes('"data-tip"'), "the words go to the one tooltip");
});

Deno.test("one tooltip: the page mounts the tooltip once, beside the app", async () => {
  const text = await Deno.readTextFile(`${ROOT}packages/app/src/pageStart.tsx`);
  assertEquals(text.match(/<DocumentTooltips\s*\/>/g)?.length, 1);
});
