/**
 * @module
 * The vault launcher and the first-run Welcome take their room from the density spec's roles
 * (#1179, `docs/product/ui/density.md` section 5): the page pads `page-padding`, its two regions
 * sit `region-gap` apart, a section's heading is `space-4` above its content, a control is
 * `space-1-5` above its description and buttons in a row are `space-2` apart. The widths come
 * from tokens too, and no class sets a length of its own.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { SIZE_TOKENS, SPACING_TOKENS } from "@notorious/ui";
import { Welcome } from "../src/welcome.tsx";
import type { AppSnapshot, VaultRecord } from "../src/types.ts";

const idle = async () => {};
const ACTIONS = { createVault: idle, openVault: idle, forgetVault: idle, refresh: idle };
const APP: AppSnapshot = {
  vault: null,
  entries: [],
  recent: [],
  defaultLocation: "C:\\Users\\Sam\\Documents\\Notorious",
  person: "Sam",
};
const VAULT: VaultRecord = {
  id: "01JB8Q00000000000000000VLT",
  path: "C:\\Users\\Sam\\Documents\\Notorious\\My vault",
  name: "My vault",
  lastOpened: "2026-10-05T12:00:00Z",
};

/**
 * Every class the screen draws, one entry per element, each a list of its classes.
 */
function classLists(markup: string): string[][] {
  return [...markup.matchAll(/class="([^"]*)"/g)].map((match) => (match[1] ?? "").split(" "));
}

/**
 * The classes Tailwind turns into a length: padding, gap, margin, width and height utilities.
 */
const LENGTH_CLASS = /^-?(p|px|py|ps|pe|pt|pb|gap|gap-x|gap-y|m|mx|my|w|h|max-w|min-w)-/;

/**
 * The welcome screen's own lengths: the classes it sets, without the kit's `nui-` parts.
 */
function lengthClasses(markup: string): string[] {
  return classLists(markup).flat().filter((name) => LENGTH_CLASS.test(name));
}

/**
 * The element whose classes hold every one of `wanted`, or a failure naming them.
 */
function elementWith(markup: string, ...wanted: string[]): string[] {
  const found = classLists(markup).find((list) => wanted.every((name) => list.includes(name)));
  assert(found !== undefined, `no element has ${wanted.join(" ")}`);
  return found;
}

const firstRun = (): string => renderToStaticMarkup(<Welcome app={APP} actions={ACTIONS} />);
const launcher = (recent: readonly VaultRecord[] = [VAULT]): string =>
  renderToStaticMarkup(<Welcome app={{ ...APP, recent: [...recent] }} actions={ACTIONS} />);

Deno.test("welcome spacing: the page pads page-padding on both screens, as onboarding does", () => {
  for (const markup of [firstRun(), launcher()]) {
    const page = elementWith(markup, "nui-lifted");
    assert(page.includes("p-[var(--page-padding)]"), page.join(" "));
    assert(
      page.includes("overflow-y-auto"),
      "a short window scrolls the page instead of cutting it",
    );
    assertFalse(page.some((name) => /^p[xy]-\d/.test(name)), "no step of its own beside the role");
  }
});

Deno.test("welcome spacing: the launcher's regions are region-gap apart and wrap when narrow", () => {
  const row = elementWith(launcher(), "gap-[var(--region-gap)]");
  assert(row.includes("flex-wrap"), "Add a vault drops under the list in a narrow window");
  assert(row.includes("max-w-[calc(var(--launcher-width)-var(--page-padding)*2)]"));
  const list = elementWith(launcher(), "flex-[1_1_var(--menu-width)]");
  assert(list.includes("min-w-0"), "the list may shrink to the column it wraps into");
  const actions = elementWith(launcher(), "w-[var(--menu-width)]");
  assert(actions.includes("max-w-full"), "the actions never run past a narrow page");
});

Deno.test("welcome spacing: headings, descriptions and button rows take the spec's steps", () => {
  const markup = launcher();
  const headed = classLists(markup).filter((list) => list.includes("gap-[var(--space-4)]"));
  assertEquals(headed.length, 2, "Recent vaults and Add a vault each sit space-4 under a heading");
  const described = classLists(markup).filter((list) => list.includes("gap-[var(--space-1-5)]"));
  assertEquals(described.length, 2, "each add button sits space-1-5 over its description");
  const buttons = elementWith(firstRun(), "gap-[var(--space-2)]", "flex-wrap");
  assert(buttons.includes("justify-center"), buttons.join(" "));
  const column = elementWith(firstRun(), "max-w-[var(--dialog-width-md)]");
  assert(column.includes("my-auto"), "the column centers while it fits and scrolls from its top");
});

Deno.test("welcome spacing: the steps the issue named are gone", () => {
  const drawn = [...lengthClasses(firstRun()), ...lengthClasses(launcher())];
  for (const old of ["px-12", "py-8", "gap-5", "gap-3", "max-w-[440px]", "max-w-[880px]"]) {
    assertFalse(drawn.includes(old), `${old} is still drawn`);
  }
});

Deno.test("welcome spacing: no class sets a raw length, and every token it reads exists", () => {
  const known = new Set([...Object.keys(SPACING_TOKENS), ...Object.keys(SIZE_TOKENS)]);
  for (const name of [...lengthClasses(firstRun()), ...lengthClasses(launcher())]) {
    assertFalse(/\[[^\]]*\d(px|rem|em)\b/.test(name), `${name} sets a length of its own`);
    for (const match of name.matchAll(/var\(--([a-z0-9-]+)\)/g)) {
      assert(known.has(match[1] ?? ""), `${name} reads --${match[1]}, which is no token`);
    }
  }
});

Deno.test("welcome spacing: the widths the tokens give are the spec's", () => {
  assertEquals(SIZE_TOKENS["launcher-width"] - SPACING_TOKENS["page-padding"] * 2, 800);
  assertEquals(SIZE_TOKENS["dialog-width-md"], 520, "the column onboarding's steps use");
  assertEquals(SPACING_TOKENS["region-gap"], 40);
  assertEquals(SPACING_TOKENS["space-4"], 16);
  assertEquals(SPACING_TOKENS["space-1-5"], 6);
  assertEquals(SPACING_TOKENS["space-2"], 8);
});

Deno.test("welcome spacing: hostile and many vaults keep the same layout", async () => {
  const plain = lengthClasses(launcher());
  const names = [...PROTOTYPE_WORDS, ...TEXT_EDGES];
  const hostile = names.map((name, index) => ({
    ...VAULT,
    id: `01JB8Q0000000000000000${String(index).padStart(4, "0")}`,
    name,
    path: `C:\\Vaults\\${name}`,
  }));
  await expectPrototypeUntouched(() => {
    const markup = launcher(hostile);
    // A row's text never adds a length class, so the page's layout stays as it is with one vault.
    assertEquals(new Set(lengthClasses(markup)), new Set(plain));
    assertFalse(markup.includes("<script"), "script-shaped names are drawn as text");
  });
});
