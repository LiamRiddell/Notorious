import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { fromFileUrl, join } from "@std/path";
import { TEXT_EDGES, VALUE_EDGES } from "#test-kit";
import { appPage } from "../../apps/desktop/ui/appPage.ts";
import {
  type BoundaryRules,
  checkSpecifier,
  isStoryHarnessImport,
  type Owner,
  readImportMap,
  RULES,
} from "../../tools/boundaries.ts";
import { insideStyleElement } from "../configuration/styleElement.ts";
import { stylesOfPage } from "../scripts/pageStyles.ts";

const ROOT = fromFileUrl(new URL("../../", import.meta.url));

Deno.test("page styles: the app page's own style element is what Storybook carries", async () => {
  const page = await appPage({
    script: "",
    second: "",
    styles: ".kit-rule { color: red; }",
  });
  const styles = stylesOfPage(page);
  assert(styles !== undefined);
  // Both themes' tokens, the desktop rules and the bundled sheet, as the app has them.
  assertStringIncludes(styles, `[data-theme="dark"]`);
  assertStringIncludes(styles, "prefers-color-scheme: dark");
  assertStringIncludes(styles, "overflow: hidden");
  assertStringIncludes(styles, ".kit-rule { color: red; }");
  assert(!styles.includes("<style>") && !styles.includes("</style>"));
});

Deno.test("page styles: a page without exactly one style element is refused", () => {
  assertEquals(stylesOfPage("<html></html>"), undefined);
  assertEquals(stylesOfPage("</style><style>a"), undefined);
  assertEquals(stylesOfPage("<style>a</style><style>b</style>"), undefined);
  assertEquals(stylesOfPage("<style> a </style>"), "a");
  for (const text of TEXT_EDGES) assertEquals(stylesOfPage(text), undefined);
  for (const value of VALUE_EDGES) {
    assertEquals(Reflect.apply(stylesOfPage, undefined, [value]), undefined);
  }
});

const CANVAS: Owner = {
  kind: "package",
  name: "canvas",
  folder: join(ROOT, "packages", "canvas"),
};
const STORY = join(ROOT, "packages", "canvas", "stories", "board.stories.tsx");
const SOURCE = join(ROOT, "packages", "canvas", "src", "scene", "boardScene.ts");

Deno.test("boundaries: a story may import the story harness and nothing else outside", () => {
  const harness = "../../../storybook/harness/boardPlays.ts";
  assertEquals(checkSpecifier(RULES, {}, CANVAS, STORY, harness), undefined);
  const outside = [
    "../../../storybook/scripts/screenshots.ts",
    "../../../storybook/harness/../scripts/screenshots.ts",
    "../../../tools/boundaries.ts",
    "../../app/src/kitCards.tsx",
    "../../../storybook/harnessed/x.ts",
  ];
  for (const specifier of outside) {
    assert(
      checkSpecifier(RULES, {}, CANVAS, STORY, specifier)?.includes(
        "reaches outside",
      ),
      specifier,
    );
  }
});

Deno.test("boundaries: only a story gets the exception, and only with the rule set", () => {
  const harness = "../../../storybook/harness/boardPlays.ts";
  // A plain source file may not import the harness, however the specifier is spelled.
  assert(
    checkSpecifier(
      RULES,
      {},
      CANVAS,
      SOURCE,
      "../../../storybook/harness/x.ts",
    ),
  );
  const target = join(ROOT, "storybook", "harness", "boardPlays.ts");
  // A story gets the exception only when the rules name stories, and only in its own package.
  assert(isStoryHarnessImport(RULES, CANVAS, STORY, target));
  const withoutStories: BoundaryRules = {
    packages: RULES.packages,
    apps: RULES.apps,
    libraries: RULES.libraries,
    everywhere: RULES.everywhere,
  };
  assert(!isStoryHarnessImport(withoutStories, CANVAS, STORY, target));
  const app: Owner = {
    kind: "app",
    name: "desktop",
    folder: join(ROOT, "apps", "desktop"),
  };
  const appStory = join(ROOT, "apps", "desktop", "stories", "x.stories.tsx");
  assert(!isStoryHarnessImport(RULES, app, appStory, target));
  assert(checkSpecifier(RULES, {}, CANVAS, STORY, harness) === undefined);
});

Deno.test("boundaries: a story still may not import a library its package may not", async () => {
  const map = await readImportMap(ROOT);
  assert(
    checkSpecifier(RULES, map, CANVAS, STORY, "react")?.includes("adapter"),
  );
  assert(
    checkSpecifier(RULES, map, CANVAS, STORY, "storybook/test")?.includes(
      "import map",
    ),
  );
  assert(
    checkSpecifier(RULES, map, CANVAS, STORY, "@notorious/app")?.includes(
      "may not import",
    ),
  );
});

Deno.test("page styles: no text in the sheet can close the preview's style element", () => {
  // The slash gains a backslash before it, a character CSS reads past.
  assertEquals(
    insideStyleElement("a{}</style><script>x</script>"),
    String.raw`a{}<\/style><script>x</script>`,
  );
  assertEquals(
    insideStyleElement("</STYLE ></Style>"),
    String.raw`<\/STYLE ><\/Style>`,
  );
  assertEquals(insideStyleElement("a { color: red }"), "a { color: red }");
  for (const text of TEXT_EDGES) {
    assert(
      !/<\/style/i.test(insideStyleElement(`${text}</style>${text}`)),
      text.slice(0, 20),
    );
  }
  for (const value of VALUE_EDGES) {
    if (typeof value !== "string") {
      assertEquals(Reflect.apply(insideStyleElement, undefined, [value]), "");
    }
  }
});
