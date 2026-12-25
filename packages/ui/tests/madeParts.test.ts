/**
 * @module
 * The parts made in `src/parts/` sit beside the design system's kit under the one name `Nui`
 * (ADR-0686): a made part fills a name the kit lacks and never takes a name the kit carries; no
 * made part has a name the synced kit declares; each made part's style is in the kit amendments
 * sheet; and no made part imports `kit.ts`, which imports them. That a kit sync leaves them alone is
 * in `tools/tests/kitSync.test.ts`, and that each has its stories and unit tests is in
 * `storybook/tests/madePartStories.test.ts`. Ordinary, boundary and hostile values.
 */
import { assert, assertEquals, assertFalse, assertStrictEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { MADE_PARTS, Nui, withMadeParts } from "../kit.ts";
import { KIT } from "../src/kitLoaded.ts";
import { KIT_AMENDMENTS_CSS } from "../src/kitAmendments.ts";
import { CHANGE_ROW_CSS } from "../src/parts/changeRowCss.ts";
import { DOCKED_PANEL_CSS } from "../src/parts/dockedPanelCss.ts";
import { PLACE_MARK_CSS } from "../src/parts/placeMarkCss.ts";
import { RETURN_PILL_CSS } from "../src/parts/returnPillCss.ts";
import { WRITER_LINE_CSS } from "../src/parts/writerLineCss.ts";

/**
 * The style of each made part, by the part's name. A part added to `MADE_PARTS` is added here.
 */
const MADE_PART_CSS: Readonly<Record<keyof typeof MADE_PARTS, string>> = {
  ChangeRow: CHANGE_ROW_CSS,
  DockedPanel: DOCKED_PANEL_CSS,
  PlaceMark: PLACE_MARK_CSS,
  ReturnPill: RETURN_PILL_CSS,
  WriterLine: WRITER_LINE_CSS,
};

/**
 * The part names the synced kit declares.
 */
async function kitDeclaredNames(): Promise<readonly string[]> {
  const types = await Deno.readTextFile(new URL("../src/kit/index.d.ts", import.meta.url));
  return [...types.matchAll(/^export declare (?:function|const) ([A-Z]\w*)/gm)].map((found) =>
    found[1] ?? ""
  );
}

Deno.test("made parts: a part the kit lacks is added under its name", () => {
  const kit = { Button: () => "kit button", utils: {} };
  const made = { DockedPanel: () => "made panel" };
  const merged = withMadeParts(kit, made);
  assertStrictEquals(merged.Button, kit.Button);
  assertStrictEquals(merged.DockedPanel, made.DockedPanel);
  assertEquals(Object.keys(merged).sort(), ["Button", "DockedPanel", "utils"]);
  // Neither side is written to.
  assertEquals(Object.keys(kit), ["Button", "utils"]);
  assertEquals(Object.keys(made), ["DockedPanel"]);
});

Deno.test("made parts: boundary: a name the kit carries is the kit's", () => {
  const kitPanel = () => "kit panel";
  const merged = withMadeParts({ DockedPanel: kitPanel }, { DockedPanel: () => "made panel" });
  assertStrictEquals(merged.DockedPanel, kitPanel);
  assertEquals(withMadeParts({}, {}), {});
  assertEquals(Object.keys(withMadeParts({ Button: 1 }, {})), ["Button"]);
});

Deno.test("made parts: hostile: a prototype word as a part's name changes no prototype", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      const made: object = JSON.parse(`{"${word}": {"polluted": true}}`);
      const merged = withMadeParts({ Button: 1 }, made);
      assertEquals(merged.Button, 1, word);
      assertFalse("polluted" in {}, word);
    }
  });
});

Deno.test("made parts: Nui is the whole kit with the made parts beside it", async () => {
  const declared = await kitDeclaredNames();
  assertEquals(declared.length, 114, "the synced kit's parts");
  for (const name of declared) {
    assertStrictEquals(Reflect.get(Nui, name), Reflect.get(KIT, name), name);
  }
  assertStrictEquals(Nui.utils, KIT.utils);
  // Every name of the kit's object, and one more for each made part.
  assertEquals(Object.keys(Nui).length, Object.keys(KIT).length + Object.keys(MADE_PARTS).length);
  assertEquals(typeof Nui.Button, "function");
  assertEquals(typeof Nui.DockedPanel, "function");
  assertStrictEquals(Nui.DockedPanel, MADE_PARTS.DockedPanel);
});

Deno.test("made parts: no made part has a name the synced kit declares", async () => {
  const declared = new Set(await kitDeclaredNames());
  for (const name of Object.keys(MADE_PARTS)) {
    assertFalse(
      declared.has(name),
      `the kit ships ${name} now: take the made part out of packages/ui/src/parts and use the kit's`,
    );
    assertFalse(Object.hasOwn(KIT, name), `${name} is on the kit's object`);
  }
});

Deno.test("made parts: each made part's style is in the kit amendments sheet, in tokens", () => {
  for (const [name, css] of Object.entries(MADE_PART_CSS)) {
    assert(css.length > 0, name);
    assert(KIT_AMENDMENTS_CSS.includes(css), `${name}'s style is in KIT_AMENDMENTS_CSS`);
    // A length is a token, zero or a percentage of the part itself; never a number of pixels.
    assertEquals(css.match(/\b\d+(?:\.\d+)?(?:px|rem|em|ms|s)\b/g), null, name);
    assertEquals(css.match(/#[0-9a-f]{3,8}\b|rgba?\(/gi), null, name);
  }
});

Deno.test("made parts: no file of src/parts imports kit.ts, which imports them", async () => {
  const folder = new URL("../src/parts/", import.meta.url);
  let read = 0;
  for await (const entry of Deno.readDir(folder)) {
    if (!entry.isFile) continue;
    const source = await Deno.readTextFile(new URL(entry.name, folder));
    read += 1;
    assertFalse(/from\s+["'][^"']*(?:\/kit\.ts|@notorious\/ui\/kit)["']/.test(source), entry.name);
    assertFalse(
      /import\s+["'][^"']*(?:\/kit\.ts|@notorious\/ui\/kit)["']/.test(source),
      entry.name,
    );
  }
  assert(read >= 3, "the made parts were read");
});
