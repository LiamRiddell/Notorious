/**
 * @module
 * Every floating part is placed by `chrome-inset` and `chrome-gap` (design specification 2.1.5,
 * #1697): none of the parts the specification lists keeps a placement written as a number of the
 * spacing scale (`top-16`, `top-14`, `top-3`, `bottom-16`, `bottom-3`), and the two derived
 * placements, under the top islands and over the bottom ones, are written once as `calc()` of
 * tokens in `islandClasses.ts`.
 */
import { assert, assertEquals } from "@std/assert";
import { fromFileUrl } from "@std/path";

const ROOT = fromFileUrl(new URL("../../", import.meta.url));

/**
 * The floating parts section 4.3.1 lists, as files of the repository.
 */
const FLOATING_PARTS: readonly string[] = [
  "packages/app/src/railColumn.tsx",
  "packages/app/src/boardChrome.tsx",
  "packages/app/src/boardIsland.tsx",
  "packages/app/src/boardPanel.tsx",
  "packages/app/src/findBar.tsx",
  "packages/app/src/linkPicker.tsx",
  "packages/app/src/recoveryParts.tsx",
  "packages/app/src/recoveryBanner.tsx",
  "packages/app/src/readOnlyBanner.tsx",
  "packages/app/src/pluginLeftBanner.tsx",
  "packages/app/src/toastLayer.tsx",
  "packages/ui/src/parts/dockedPanel.tsx",
  "packages/plugin-frames/src/framesPanel.tsx",
  "packages/plugin-layers/src/layersPanel.tsx",
  "packages/plugin-comments/src/commentsPanel.tsx",
  "packages/plugin-timers/src/boardTimerCard.tsx",
  "packages/plugin-tags/src/tagHighlightPill.tsx",
  "packages/plugin-presence/src/floatingEmojiLayer.tsx",
];

/**
 * A placement written as a number of the spacing scale rather than a token.
 */
const SCALE_PLACEMENT = /(?<![\w-])(?:top|bottom)-(?:3|14|16)(?![\w-])/;

Deno.test("chrome placement: no floating part keeps a placement written as a spacing number", async () => {
  const found: string[] = [];
  for (const path of FLOATING_PARTS) {
    const text = await Deno.readTextFile(`${ROOT}${path}`);
    assert(text.length > 0, `${path} is a file of the repository`);
    if (SCALE_PLACEMENT.test(text)) found.push(path);
  }
  assertEquals(found, []);
});

Deno.test("chrome placement: the two derived placements are calc of tokens, written once", async () => {
  const text = await Deno.readTextFile(`${ROOT}packages/app/src/islandClasses.ts`);
  const tokens = "calc(var(--chrome-inset)+var(--island-size)+var(--chrome-gap))";
  assert(text.includes(`top-[${tokens}]`), "under the top islands");
  assert(text.includes(`bottom-[${tokens}]`), "over the bottom islands");
  for (const path of FLOATING_PARTS) {
    const part = await Deno.readTextFile(`${ROOT}${path}`);
    assert(!part.includes(tokens), `${path} uses the shared class, not its own calc`);
  }
});
